import { useState } from 'react';
import * as ImagePicker from 'expo-image-picker';
import { prepareExpensePhoto } from '../funds/expense-photo';
import { MAX_NEW_PHOTOS } from './repair-model';

/** Photos of a device taken for one action; `onError` gets the words to show. */
export function useDevicePhotos(onError: (message: string) => void) {
  const [photos, setPhotos] = useState<string[]>([]);
  const take = async () => {
    onError('');
    try {
      const access = await ImagePicker.requestCameraPermissionsAsync();
      if (!access.granted) return onError('Allow camera access to photograph the device');
      const result = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 1 });
      if (result.canceled || !result.assets[0]) return;
      const uri = await prepareExpensePhoto(result.assets[0]);
      setPhotos((current) => [...current, uri].slice(0, MAX_NEW_PHOTOS));
    } catch (failure) {
      onError(failure instanceof Error ? failure.message : 'Could not add the photo');
    }
  };
  return { photos, setPhotos, take };
}
