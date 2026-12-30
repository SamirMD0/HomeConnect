import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Modal } from '../../../components/ui/Modal';
import { RefreshFailed } from '../../../components/ui/RefreshFailed';
import { serviceJobsApi } from '../api/service-jobs.api';
import { readRetry } from '../hooks/useServiceJobs';
import type { ServiceJobPhoto, ServiceJobPhotoStage } from '../types/service.types';

const STAGES: { stage: ServiceJobPhotoStage; label: string }[] = [
  { stage: 'INTAKE', label: 'Received' },
  { stage: 'DELIVERY', label: 'Handed back' },
];

/**
 * The job's photos as a strip per stage (taken on a phone, kept on this PC).
 * Images come through the authed photo route, never a public URL.
 */
export function ServiceJobPhotos({ serviceJobId }: { serviceJobId: string }) {
  const photos = useQuery({
    queryKey: ['service-jobs', 'detail', serviceJobId, 'photos'],
    queryFn: () => serviceJobsApi.photos(serviceJobId),
    ...readRetry,
  });
  const [open, setOpen] = useState<ServiceJobPhoto | null>(null);
  if (photos.isLoading) return <p role="status" className="text-sm text-slate-500">Loading photos…</p>;
  if (!photos.data) {
    return (
      <p role="alert" className="text-sm text-red-700">
        Photos could not be loaded. <button type="button" className="font-semibold underline" onClick={() => void photos.refetch()}>Retry</button>
      </p>
    );
  }
  const list = photos.data;
  return (
    <div className="space-y-4">
      {photos.isError && <RefreshFailed englishOnly onRetry={() => void photos.refetch()} />}
      {!list.length && <p className="text-sm text-slate-500">No photos. Photos are added from the phone app.</p>}
      {STAGES.map(({ stage, label }) => {
        const own = list.filter((photo) => photo.stage === stage);
        if (!own.length) return null;
        return (
          <div key={stage} className="space-y-2">
            <p className="text-sm font-semibold text-slate-700">
              {label} <span className="font-normal text-slate-500">({own.length})</span>
            </p>
            <div className="flex flex-wrap gap-3" data-testid={`service-photos-${stage.toLowerCase()}`}>
              {own.map((photo) => <PhotoImage key={photo.id} photo={photo} className="h-24 w-24 object-cover" onOpen={() => setOpen(photo)} />)}
            </div>
          </div>
        );
      })}
      <Modal isOpen={Boolean(open)} onClose={() => setOpen(null)} title="Photo" size="lg">
        {open ? <PhotoImage photo={open} className="max-h-[70vh] w-full rounded-md object-contain" /> : null}
      </Modal>
    </div>
  );
}

/** One photo: a thumbnail that opens when `onOpen` is given. A photo that will not load can be tried again. */
function PhotoImage({ photo, className, onOpen }: { photo: ServiceJobPhoto; className: string; onOpen?: () => void }) {
  const [url, setUrl] = useState('');
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    let created = '';
    setUrl('');
    setFailed(false);
    serviceJobsApi
      .photo(photo.serviceJobId, photo.id)
      .then((blob) => {
        if (!live) return;
        created = URL.createObjectURL(blob);
        setUrl(created);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
      if (created) URL.revokeObjectURL(created);
    };
  }, [photo.serviceJobId, photo.id, attempt]);
  if (failed) {
    return (
      <div className={`${className} grid min-h-24 place-content-center rounded-lg border border-slate-200 bg-slate-50 p-1 text-center text-xs text-red-700`}>
        Photo did not load
        <button type="button" className="font-semibold underline" onClick={() => setAttempt((value) => value + 1)}>Retry</button>
      </div>
    );
  }
  if (!url) return <div className={`${className} min-h-24 animate-pulse rounded-lg bg-slate-100`} />;
  const image = <img src={url} alt={`Service job photo by ${photo.createdBy.fullName}`} className={className} onError={() => setFailed(true)} />;
  if (!onOpen) return image;
  return (
    <button type="button" onClick={onOpen} className="shrink-0 overflow-hidden rounded-lg border border-slate-200 hover:border-brand-400" aria-label={`Open photo taken by ${photo.createdBy.fullName}`}>
      {image}
    </button>
  );
}
