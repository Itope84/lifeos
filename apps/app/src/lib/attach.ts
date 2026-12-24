import { getDocumentAsync } from 'expo-document-picker';
import { Platform } from 'react-native';
import { ApiError } from './api';
import { useSession } from './session';

export interface Picked {
  /** The upload's id once it's on the server. */
  id?: string;
  key: string;
  name: string;
  mime: string;
  size: number;
  /** A local preview for images (object URL). */
  preview?: string;
  error?: string;
}

/** A picked file: a browser File on the web, a content URI in the Android app. */
export interface Pickable {
  name: string;
  type: string;
  size: number;
  file?: File;
  uri?: string;
}

const fromFile = (file: File): Pickable => ({
  name: file.name,
  type: file.type,
  size: file.size,
  file,
});

/** Opens the system file picker (camera, photos, files on a phone). */
export async function pickFiles(): Promise<Pickable[]> {
  if (Platform.OS !== 'web') {
    const res = await getDocumentAsync({ multiple: true, copyToCacheDirectory: true });
    if (res.canceled) return [];
    return res.assets.map((a) => ({
      name: a.name,
      type: a.mimeType ?? 'application/octet-stream',
      size: a.size ?? 0,
      uri: a.uri,
    }));
  }
  if (typeof document === 'undefined') return [];
  return new Promise((done) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.style.display = 'none';
    input.onchange = () => {
      done(Array.from(input.files ?? []).map(fromFile));
      input.remove();
    };
    document.body.appendChild(input);
    input.click();
  });
}

/** Uploads one file; resolves to its id, which a message then claims. */
export { fromFile };

export async function upload(p: Pickable): Promise<string> {
  const { id } = await post<{ id?: string }>('/uploads', p);
  if (!id) throw new ApiError(0, 'Upload failed');
  return id;
}

/** Puts a file in a note, at its end; resolves to the note's new text. */
export async function attachToNote(scope: string, slug: string, p: Pickable): Promise<string> {
  return (await post<{ text: string }>(`/notebooks/${scope}/${slug}/files`, p)).text;
}

async function post<T>(path: string, p: Pickable): Promise<T> {
  const { token, server } = useSession.getState();
  const form = new FormData();
  if (p.file) form.append('file', p.file, p.name);
  // React Native's FormData takes a file as { uri, name, type }.
  else form.append('file', { uri: p.uri, name: p.name, type: p.type } as unknown as Blob);
  let res: Response;
  try {
    res = await fetch(`${server}/api${path}`, {
      method: 'POST',
      headers: token ? { authorization: `Bearer ${token}` } : {},
      body: form,
    });
  } catch {
    throw new ApiError(0, "Can't reach LifeOS.");
  }
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new ApiError(res.status, data.error ?? 'Upload failed');
  return data;
}
