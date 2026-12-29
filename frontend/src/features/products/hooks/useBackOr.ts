import { useNavigate } from 'react-router-dom';

/** Back to the list the page was opened from, with its filters; a page opened directly goes to `fallback`. */
export function useBackOr(fallback: string) {
  const navigate = useNavigate();
  return () => {
    if (((window.history.state as { idx?: number } | null)?.idx ?? 0) > 0) navigate(-1);
    else navigate(fallback);
  };
}
