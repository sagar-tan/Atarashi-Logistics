// Typings for the MSG91 widget. The SDK ships raw .ts sources that fail strict
// typechecking, so tsconfig `paths` points here instead of at its source.
declare module '@msg91comm/sendotp-react-native' {
  import type { ComponentType } from 'react';

  export interface VerificationResult {
    success: boolean;
    /** Access token on success, error text on failure. */
    message?: string;
    identifier?: string;
  }

  export interface DefaultWidgetProps {
    visible: boolean;
    onClose: () => void;
    onCompletion?: (result: VerificationResult) => void;
    widgetId: string;
    tokenAuth: string;
    theme?: 'light' | 'dark' | 'system';
    primaryColor?: string;
    primaryButtonTextColor?: string;
    matchBorderToPrimaryColor?: boolean;
    defaultCountry?: { name: string; code: string; dial_code: string; flag: string };
    defaultVerificationType?: 'mobile' | 'email';
    autoFocus?: boolean;
  }

  export const DefaultWidget: ComponentType<DefaultWidgetProps>;
}
