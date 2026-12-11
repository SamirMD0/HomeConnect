import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { businessDateToPrisma, parseBusinessDate, prismaDateToBusinessDate } from '../financial/domain/business-date';
import { accountingError, balanceJournalLines } from './money';
import { lockAccountingSettings, postingDate } from './periods';
import {isSerializationConflict} from '../financial/infrastructure/serialization';
import type { CaptureInput, JournalLineInput, PostResult, ResolvedJournalLine, StoredAccountingSnapshot } from './types';

const json = (value: unknown): Prisma.InputJsonValue => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
export function samePosition(a: readonly ResolvedJournalLine[], b: readonly ResolvedJournalLine[]) {
  const key=(line: ResolvedJournalLine) => JSON.stringify({ accountId:line.accountId, branchId:line.branchId, side:line.side, amountUsd:new Prisma.Decimal(line.amountUsd).toFixed(2),
    nativeAmount:new Prisma.Decimal(line.nativeAmount).toFixed(2), currency:line.currency, exchangeRate:new Prisma.Decimal(line.exchangeRate).toFixed(6),
    customerId:line.customerId??null, supplierId:line.supplierId??null, staffUserId:line.staffUserId??null, cashBoxId:line.cashBoxId??null, chequeId:line.chequeId??null,
    productId:line.productId??null, location:line.location??null, transferId:line.transferId??null, exactInventoryUsd:line.exactInventoryUsd??null });
  return JSON.stringify(a.map(key).sort())===JSON.stringify(b.map(key).sort());
}
export async function resolveJournalLines(tx: Prisma.TransactionClient, lines: readonly JournalLineInput[]): Promise<ResolvedJournalLine[]> {
  const keys=[...new Set(lines.filter(line=>!line.accountId && line.accountKey).map(line=>line.accountKey!))];
  const rules=keys.length ? await tx.postingRule.findMany({ where: { systemKey:{in:keys} } }) : [];
  const accounts=new Map(rules.map(rule=>[rule.systemKey,rule.accountId]));
  return lines.map(line=>{
    const accountId=line.accountId??accounts.get(line.accountKey!);
    if (!accountId) throw accountingError('Accounting mappings need admin review; nothing was saved','تحتاج التعيينات المحاسبية إلى مراجعة المسؤول؛ لم يتم الحفظ');
    return {...line,accountId};
  });
}

export async function writeJournalEntry(tx: Prisma.TransactionClient, input: {
  eventId?: string; sourceType: string; sourceId: string; sourceRevision: number; sourceEvent: string;
  entryDate: Date; kind: string; memo: string; createdById: string; reversalOfId?: string; lines: readonly JournalLineInput[];
}) {
  const balanced=balanceJournalLines(input.lines,input.kind!=='MANUAL');
  if (balanced.length<2) throw accountingError('A journal needs at least two native lines','يحتاج القيد إلى طرفين على الأقل بالعملة الأصلية');
  const lines=await resolveJournalLines(tx,balanced);
  // Some business commands validate their deferred branch links immediately.
  // The journal header and its nested lines still need one atomic insertion.
  await tx.$executeRawUnsafe('SET CONSTRAINTS journal_entries_balanced, journal_lines_balanced DEFERRED');
  const year=input.entryDate.getUTCFullYear();
  const sequence=await tx.journalSequence.upsert({ where:{year},create:{year,lastNumber:1},update:{lastNumber:{increment:1}} });
  const {lines:unused,...header}=input; void unused;
  return tx.journalEntry.create({ data:{...header,number:`JV-${year}-${String(sequence.lastNumber).padStart(6,'0')}`,
    lines:{create:lines.map((line,position)=>{const {accountKey,...data}=line;return {...data,accountSystemKey:accountKey??null,position,id:randomUUID()};})} } });
}

export class AccountingService {
  /** Called by trusted stored-source adapters after their business aggregate is complete. */
  static async capture(tx: Prisma.TransactionClient, input: CaptureInput) {
    parseBusinessDate(input.businessDate);
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${input.sourceType}:${input.sourceId}`},0))::text`;
    const key={sourceType:input.sourceType,sourceId:input.sourceId};
    const state=await tx.accountingSourceState.findUnique({where:{sourceType_sourceId:key}});
    const previous=state?.snapshot as unknown as {lines:ResolvedJournalLine[];captureKey:string;eventId:string}|undefined;
    if (previous?.captureKey===input.captureKey) {
      const captured=await tx.accountingEvent.findUniqueOrThrow({where:{id:previous.eventId}});
      const frozen=input.lines.map(line=>({...line,accountId:line.accountId??previous.lines.find(saved=>saved.accountKey===line.accountKey)?.accountId??''}));
      if (!samePosition(frozen,previous.lines) || prismaDateToBusinessDate(captured.businessDate)!==input.businessDate || captured.createdById!==input.createdById || captured.sourceEvent!==input.sourceEvent) {
        throw accountingError('This accounting event was already captured with different details','سُجّل هذا الحدث المحاسبي سابقًا بتفاصيل مختلفة');
      }
      return captured;
    }
    const revision=(state?.revision??0)+1;
    const lines=await resolveJournalLines(tx,input.lines);
    const beforeLines=previous?.lines??await resolveJournalLines(tx,input.beforeLines??[]);
    const snapshot:StoredAccountingSnapshot={version:1,captureKey:input.captureKey,memo:input.memo,lines,beforeLines,sourceSnapshot:input.sourceSnapshot,diagnostics:input.diagnostics,...(input.recapturedLate?{recapturedLate:input.recapturedLate}:{})};
    const event=await tx.accountingEvent.create({data:{...key,sourceRevision:revision,sourceEvent:input.sourceEvent,businessDate:businessDateToPrisma(input.businessDate),kind:input.kind??'AUTO',createdById:input.createdById,snapshot:json(snapshot)}});
    await tx.accountingSourceState.upsert({where:{sourceType_sourceId:key},create:{...key,revision,snapshot:json({lines,captureKey:input.captureKey,eventId:event.id})},update:{revision,snapshot:json({lines,captureKey:input.captureKey,eventId:event.id})}});
    return event;
  }

  /** All posting facts come from the immutable stored event, never an HTTP request. */
  static async post(tx: Prisma.TransactionClient, source: {id:string}, options: {settings?: Awaited<ReturnType<typeof lockAccountingSettings>>} = {}): Promise<PostResult> {
    try {
      // A capture flush passes the settings it already locked in this transaction.
      const settings=options.settings??await lockAccountingSettings(tx);
      if (!settings.openingEntryId) return {status:'OFF',entryIds:[]};
      const event=await tx.accountingEvent.findUniqueOrThrow({where:{id:source.id}});
      // Only history that existed when the opening was computed is inside it. A
      // back-dated source captured later posts in the first open month (R13).
      if (event.businessDate<settings.startDate && settings.enabledAt && event.capturedAt<=settings.enabledAt) return {status:'OPENING_ABSORBED',entryIds:[]};
      const posted=await tx.journalEntry.findMany({where:{eventId:event.id},orderBy:{number:'asc'},select:{id:true}});
      if (posted.length) return {status:'POSTED',entryIds:posted.map(row=>row.id)};
      const snapshot=event.snapshot as unknown as StoredAccountingSnapshot;
      if (snapshot.version!==1 || !Array.isArray(snapshot.lines) || !Array.isArray(snapshot.beforeLines) || snapshot.diagnostics?.length) {
        throw accountingError('The stored accounting source needs admin review; nothing was saved','يحتاج المصدر المحاسبي المحفوظ إلى مراجعة المسؤول؛ لم يتم الحفظ');
      }
      if (samePosition(snapshot.lines,snapshot.beforeLines)) return {status:'NO_MONETARY_EFFECT',entryIds:[]};
      const date=await postingDate(tx,prismaDateToBusinessDate(event.businessDate<settings.startDate?settings.startDate:event.businessDate));
      const actor=event.createdById;
      if (!actor) throw accountingError('The source has no recorded accounting actor','المصدر لا يتضمن المستخدم الذي سجّل العملية');
      const previous=await tx.journalEntry.findFirst({where:{sourceType:event.sourceType,sourceId:event.sourceId,sourceRevision:{lt:event.sourceRevision},sourceEvent:event.sourceEvent,reversal:null},include:{lines:{orderBy:{position:'asc'}}},orderBy:{sourceRevision:'desc'}});
      const entries:string[]=[];
      const priorLines:JournalLineInput[]=previous?previous.lines.map(line=>({accountKey:line.accountSystemKey??undefined,accountId:line.accountId,branchId:line.branchId,side:line.side as 'DEBIT'|'CREDIT',amountUsd:line.amountUsd.toFixed(2),currency:line.currency,nativeAmount:line.nativeAmount.toFixed(2),exchangeRate:line.exchangeRate.toFixed(6),description:line.description,
        customerId:line.customerId,supplierId:line.supplierId,staffUserId:line.staffUserId,cashBoxId:line.cashBoxId,chequeId:line.chequeId,productId:line.productId,location:line.location as JournalLineInput['location'],transferId:line.transferId,exactInventoryUsd:line.exactInventoryUsd?.toFixed(6)})):snapshot.beforeLines;
      if (priorLines.length) {
        const reverse=await writeJournalEntry(tx,{eventId:event.id,sourceType:event.sourceType,sourceId:event.sourceId,sourceRevision:event.sourceRevision,sourceEvent:`REVERSAL:${event.sourceEvent}`,entryDate:date,kind:'REVERSAL',memo:`Reversal / قيد عكسي — ${snapshot.memo}`,createdById:actor,reversalOfId:previous?.id,
          lines:priorLines.map(line=>({...line,side:line.side==='DEBIT'?'CREDIT':'DEBIT'}))});
        entries.push(reverse.id);
      }
      if (snapshot.lines.length) {
        const entry=await writeJournalEntry(tx,{eventId:event.id,sourceType:event.sourceType,sourceId:event.sourceId,sourceRevision:event.sourceRevision,sourceEvent:event.sourceEvent,entryDate:date,kind:event.kind,memo:snapshot.memo,createdById:actor,lines:snapshot.lines});
        entries.push(entry.id);
      }
      return {status:entries.length?'POSTED':'NO_MONETARY_EFFECT',entryIds:entries};
    } catch (error) {
      if (isSerializationConflict(error)) throw error;
      if (error instanceof Error && 'code' in error && error.code==='ACCOUNTING_POSTING_FAILED') throw error;
      const failure=accountingError('Accounting could not record this operation; nothing was saved. Ask an admin to review it','تعذّر تسجيل العملية محاسبيًا؛ لم يتم الحفظ. اطلب من المسؤول مراجعتها');
      Object.defineProperty(failure,'cause',{value:error});
      throw failure;
    }
  }
}
