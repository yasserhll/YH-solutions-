import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api/client';

/**
 * A private file (bon photo, BL, facture) fetched with the user's token and
 * shown through a `blob:` URL — WITHOUT leaking memory.
 *
 * Field bug 2026-12-04 (blank screen after hours of use on a pompiste's
 * phone): the photos used to be fetched by a query whose result WAS the
 * `URL.createObjectURL(...)` string. A blob URL pins the whole image in
 * memory until it is revoked, and nothing ever revoked them — every refetch
 * (each bon saved invalidates ['bons'], back-online invalidates everything)
 * downloaded the photos again and pinned one more copy, all day long.
 *
 * Now the query caches the Blob itself (freed by the garbage collector once
 * the query is dropped, 60 s after the last thumbnail using it unmounts), and
 * the blob URL lives exactly as long as the component showing it. The key
 * root `file` is outside every fuel / bons key, so saving a bon never
 * re-downloads its photos (a stored file never changes for a given id).
 */
export function useAuthedFileUrl(path: string | null) {
  const { data: blob, isLoading, isError } = useQuery({
    queryKey: ['file', path],
    queryFn: () => api.get<Blob>(path!, { responseType: 'blob' }).then((r) => r.data),
    enabled: !!path,
    staleTime: Infinity,
    gcTime: 60_000,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!blob) {
      setUrl(null);
      return;
    }
    const objectUrl = URL.createObjectURL(blob);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [blob]);
  return { url, isLoading: isLoading || (!!blob && !url), isError };
}

/** Queries refreshed by "refresh everything" (back online, offline actions sent) — never the files, which never change. */
export const notAFile = (query: { queryKey: readonly unknown[] }) => query.queryKey[0] !== 'file';
