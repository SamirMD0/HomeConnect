import type React from 'react';
import { Stack } from 'expo-router';
import { ScreenHeader } from '../ui/ScreenHeader';
import { useColors } from '../theme/ThemeProvider';
const titles: Record<string, string> = {
  bill: 'Supplier bill',
  'pending-bills': 'Pending bills',
  invoice: 'Supplier invoice',
  payment: 'Payment',
  statement: 'Supplier statement',
  count: 'Stock count',
  'connection-log': 'Connection details',
  receivables: 'Receivables',
  'my-cash': 'My cash',
  handover: 'Hand over',
  expense: 'New expense',
  'handovers-waiting': 'Handovers waiting',
  cheque: 'Take a cheque',
  cheques: 'Cheques',
  owner: 'Owner view',
  repairs: 'Repairs',
  'repair-new': 'New repair',
  'repair/[id]': 'Repair',
  'repair-status/[id]': 'Update status',
  'repair-edit/[id]': 'Edit repair',
  returns: 'Returns',
  'return-new': 'New return',
  'return/[id]': 'Return',
  approvals: 'Approvals',
  warranty: 'Warranty check',
  'print-requests': 'My print requests',
  'print-bulk': 'Print at shop',
  'cards-needed': 'Needs new card',
  notifications: 'Notifications',
};
export function TabStack() {
  const colors = useColors();
  return (
    <Stack
      screenOptions={({ route }) => ({
        title: titles[route.name] ?? route.name,
        // Centred blue title and back chevron. The bell lives in the branch header above.
        header: ({ navigation, options, back }) => (
          <ScreenHeader
            title={
              typeof options.title === 'string' ? options.title : (titles[route.name] ?? route.name)
            }
            onBack={back ? navigation.goBack : undefined}
            // Screens add header icons (PDF, Share) with Stack.Screen options.headerRight.
            right={options.headerRight?.({ canGoBack: Boolean(back) }) as React.ReactNode}
            topInset={false}
          />
        ),
        contentStyle: { backgroundColor: colors.background },
      })}
    >
      <Stack.Screen name="index" options={{ headerShown: false }} />
    </Stack>
  );
}
