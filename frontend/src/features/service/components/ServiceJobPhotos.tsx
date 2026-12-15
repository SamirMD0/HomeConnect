import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Modal } from '../../../components/ui/Modal';
import { serviceJobsApi } from '../api/service-jobs.api';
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
  });
  const [open, setOpen] = useState<ServiceJobPhoto | null>(null);
  if (photos.isLoading) return <p className="text-sm text-slate-500">Loading photos…</p>;
  if (photos.isError) return <p role="alert" className="text-sm text-red-700">Photos could not be loaded.</p>;
  const list = photos.data ?? [];
  if (!list.length) return <p className="text-sm text-slate-500">No photos.</p>;
  return (
    <div className="space-y-4">
      {STAGES.map(({ stage, label }) => {
        const own = list.filter((photo) => photo.stage === stage);
        if (!own.length) return null;
        return (
          <div key={stage} className="space-y-2">
            <p className="text-sm font-semibold text-slate-700">
              {label} <span className="font-normal text-slate-500">({own.length})</span>
            </p>
            <div className="flex gap-3 overflow-x-auto pb-1" data-testid={`service-photos-${stage.toLowerCase()}`}>
              {own.map((photo) => (
                <PhotoThumb key={photo.id} photo={photo} onOpen={() => setOpen(photo)} />
              ))}
            </div>
          </div>
        );
      })}
      <Modal isOpen={Boolean(open)} onClose={() => setOpen(null)} title="Photo">
        {open ? <PhotoImage photo={open} className="max-h-[70vh] w-full rounded-md object-contain" /> : null}
      </Modal>
    </div>
  );
}

function PhotoThumb({ photo, onOpen }: { photo: ServiceJobPhoto; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="shrink-0 overflow-hidden rounded-lg border border-slate-200 hover:border-brand-400"
      aria-label={`Open photo taken by ${photo.createdBy.fullName}`}
    >
      <PhotoImage photo={photo} className="h-24 w-24 object-cover" />
    </button>
  );
}

function PhotoImage({ photo, className }: { photo: ServiceJobPhoto; className: string }) {
  const [url, setUrl] = useState('');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    let created = '';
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
  }, [photo.serviceJobId, photo.id]);
  if (failed) return <div className={`${className} grid place-items-center bg-slate-50 text-xs text-red-700`}>Not found</div>;
  if (!url) return <div className={`${className} animate-pulse bg-slate-100`} />;
  return <img src={url} alt={`Service job photo by ${photo.createdBy.fullName}`} className={className} />;
}
