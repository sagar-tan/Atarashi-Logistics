// Typings for the MSG91 headless OTP API. The SDK ships raw .ts sources that fail strict
// typechecking, so tsconfig `paths` points here instead of at its source.
// We use only OTPWidget (our own UI); the SDK's DefaultWidget popup is deliberately not typed.
declare module '@msg91comm/sendotp-react-native' {
  /** Every call resolves to MSG91's JSON reply, or undefined when initializeWidget was not called. */
  export class OTPWidget {
    static initializeWidget(widgetId: string, tokenAuth: string): Promise<void>;
    /** identifier: mobile with country code and no "+", e.g. 919876543210. */
    static sendOTP(body: { identifier: string; reqId?: string }): Promise<unknown>;
    static verifyOTP(body: { reqId: string; otp: string }): Promise<unknown>;
    /** retryChannel: 11 SMS, 4 voice, 12 WhatsApp, 3 email. */
    static retryOTP(body: { reqId: string; retryChannel?: number }): Promise<unknown>;
    static getWidgetProcess(): Promise<unknown>;
  }
}
