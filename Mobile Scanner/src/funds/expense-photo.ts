import * as FileSystem from 'expo-file-system/legacy';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import { prepareReceiptPhoto } from '../services/receipt-photo';
import { PHOTO_LIMIT_BYTES } from './funds-model';

/** The bill photo pipeline (JPEG, ≤ 2000 px), then a hard 2 MB check: the relay refuses more. */
export async function prepareExpensePhoto(photo: { uri: string; width: number; height: number }) {
  let uri = await prepareReceiptPhoto(photo);
  for (const edge of [1200, 900]) {
    const info = await FileSystem.getInfoAsync(uri);
    if (info.exists && info.size <= PHOTO_LIMIT_BYTES) return uri;
    const smaller = await manipulateAsync(uri, [{ resize: { width: edge } }], { compress: 0.6, format: SaveFormat.JPEG });
    uri = smaller.uri;
  }
  const info = await FileSystem.getInfoAsync(uri);
  if (info.exists && info.size <= PHOTO_LIMIT_BYTES) return uri;
  throw new Error('This photo is too large. Take it again closer to the receipt.');
}
