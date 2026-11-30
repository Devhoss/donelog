/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

import '@capacitor/local-notifications';
import '@capacitor/preferences';

export interface NativeDeliveryReceipt {
  receiptId: string;
  id: number;
  taskId: number;
  scope: string;
  remindAt: string;
  registrationId: string;
  deliveredAt: string;
}

declare module '@capacitor/preferences' {
  interface PreferencesPlugin {
    setSync(options: { key: string; value: string }): Promise<void>;
    removeSync(options: { key: string }): Promise<void>;
  }
}

declare module '@capacitor/local-notifications' {
  interface LocalNotificationsPlugin {
    getDeliveryReceipts(): Promise<{ receipts: NativeDeliveryReceipt[] }>;
    clearDeliveryReceipts(options: { receiptIds: string[] }): Promise<void>;
  }
}
