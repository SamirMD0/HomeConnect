/** A list that can grow is read one page at a time; without `page` the whole list is answered, as the phone sync expects. */
export type PageQuery = { page: number; pageSize: number };
export const pageWindow = ({ page, pageSize }: PageQuery) => ({ skip: (page - 1) * pageSize, take: pageSize });
export const pageAnswer = <T>(rows: T[], total: number, { page, pageSize }: PageQuery) => ({ rows, total, page, pageSize });
