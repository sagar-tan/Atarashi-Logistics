/**
 * contacts.ts
 * "Pick from contacts" for the stop editor: opens the system contact picker and returns one
 * Indian mobile number. Reading a picked contact's numbers needs READ_CONTACTS on Android, so the
 * permission is asked only here, when the customer taps the button. Nothing is uploaded or stored.
 * expo-contacts is loaded lazily: on a native build made before it was added, only this button fails.
 */

import { Alert } from 'react-native';
import { normalizeIndianPhone } from './saved-addresses';

export interface PickedContact {
  name: string;
  phone: string; // +91XXXXXXXXXX
}

function choosePhone(name: string, phones: string[]): Promise<string | null> {
  if (phones.length === 1) return Promise.resolve(phones[0]);
  return new Promise((resolve) => {
    // Android alerts show at most three buttons.
    Alert.alert(
      'Which number?',
      `${name || 'This contact'} has more than one mobile number.`,
      phones.slice(0, 3).map((p) => ({ text: p, onPress: () => resolve(p) })),
      { cancelable: true, onDismiss: () => resolve(null) }
    );
  });
}

/** Returns null when the customer cancels. Throws with a readable message on failure. */
export async function pickContactPhone(): Promise<PickedContact | null> {
  let Contacts: typeof import('expo-contacts');
  try {
    Contacts = await import('expo-contacts');
  } catch {
    throw new Error('Picking from contacts needs the latest app version. Type the number in for now.');
  }
  const permission = await Contacts.requestPermissionsAsync();
  if (permission.status !== 'granted') {
    throw new Error('Allow contacts access in Settings to pick a number, or type it in.');
  }

  const contact = await Contacts.Contact.presentPicker();
  if (!contact) return null;

  const [name, phones] = await Promise.all([contact.getFullName(), contact.getPhones()]);
  const mobiles = Array.from(
    new Set(phones.map((p) => normalizeIndianPhone(p.number)).filter((p): p is string => Boolean(p)))
  );
  if (mobiles.length === 0) {
    throw new Error(`${name || 'That contact'} has no Indian mobile number. Type it in instead.`);
  }

  const phone = await choosePhone(name, mobiles);
  if (!phone) return null;
  return { name: name.trim(), phone };
}
