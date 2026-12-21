/**
 * Android's "Font size" setting can reach 200%. Pills, chips and buttons have
 * fixed heights, so type is allowed to grow by 10% at most. Every Text,
 * TextInput and navigator label uses this one number. (Its own file so code
 * that needs only the number does not load React Native.)
 */
export const FONT_SCALE_CAP = 1.1;
