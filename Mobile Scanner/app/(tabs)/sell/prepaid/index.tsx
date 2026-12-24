import { Redirect } from 'expo-router';
/** Prepaid purchases are deposits now; an old link opens the Deposits list. */
export default function Screen() { return <Redirect href="/(tabs)/sell/deposits" />; }
