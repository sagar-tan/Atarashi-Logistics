/**
 * Landing route for the Razorpay Checkout redirect (atarashi-customer://payment-result?...).
 * The in-app browser session in lib/booking-payment.ts reads the result itself; if the router also opens
 * this route, step straight back to where the customer was.
 */
import { router } from 'expo-router';
import { useEffect } from 'react';
import { ActivityIndicator, View } from 'react-native';

export default function PaymentResult() {
  useEffect(() => {
    if (router.canGoBack()) router.back();
    else router.replace('/');
  }, []);
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
      <ActivityIndicator />
    </View>
  );
}
