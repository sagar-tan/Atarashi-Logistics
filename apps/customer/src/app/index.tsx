/**
 * Customer home: book a parcel delivery, see orders, saved places and wallet.
 *
 * Every number shown here comes from the server: fares from POST /v1/pricing/quote, the booking from
 * POST /v1/bookings, its progress from GET /v1/bookings/:id (orders/[id] screen). There are no sample
 * addresses, simulated drivers or local fare tables. If the server can't answer, the screen says so.
 */
import type { Coordinates, ItemDetails, VehicleType } from '@atarashi/domain';
import { PROHIBITED_ITEMS_POLICY_VERSION, WEIGHT_BAND_KG, parcelSizeForWeightBand } from '@atarashi/domain';
import { Image } from 'expo-image';
import { router, useFocusEffect } from 'expo-router';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  Bike,
  Building2,
  Car,
  Check,
  ChevronRight,
  FileText,
  Home,
  MapPin,
  Package,
  RotateCcw,
  Search,
  Truck,
  User,
} from 'lucide-react-native';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { BottomNavigationBar, type CustomerNavigationTab } from '@/components/bottom-navigation-bar';
import {
  DEFAULT_ITEM_DETAILS,
  GOODS_TYPE_LABEL,
  ItemDetailsCard,
  VALUE_BAND_LABEL,
  WEIGHT_BAND_LABEL,
} from '@/components/item-details-card';
import { LocationPickerModal } from '@/components/location-picker-modal';
import { MovesSection } from '@/components/moves-section';
import { OrderHistoryTab } from '@/components/order-history-tab';
import { PaymentMethodPicker, type BookingPaymentMethod } from '@/components/payment-method-picker';
import { PackersMoversModal } from '@/components/packers-movers-modal';
import { ReviewBookingSheet } from '@/components/review-booking-sheet';
import { SavedPlacesTab } from '@/components/saved-places-tab';
import { StopDetailsCard, isStopPhoneValid, type StopDetails } from '@/components/stop-details-card';
import { Input } from '@/components/ui/input';
import { NeomorphCard } from '@/components/ui/neomorph-card';
import { PillButton } from '@/components/ui/pill-button';
import { WalletTab } from '@/components/wallet-tab';
import { useAuth } from '@/context/AuthContext';
import { useSavedAddresses } from '@/hooks/use-saved-addresses';
import { ApiError, api, type PricingQuoteResult } from '@/lib/api';
import { payForBooking } from '@/lib/booking-payment';
import { cityCenter } from '@/lib/cities';
import { PAYMENT_LABEL, formatPaise } from '@/lib/order-format';
import { openSignIn } from '@/lib/post-auth';
import { takeReorderDraft } from '@/lib/reorder';
import { normalizeIndianPhone, type SavedAddress, type SavedAddressLabel } from '@/lib/saved-addresses';
import { theme } from '@/theme/theme';

const { colors, spacing, radius, sizes } = theme;

interface VehicleOption {
  type: VehicleType;
  title: string;
  subtitle: string;
  /** Heaviest load this vehicle class takes; limits the weight bands offered. */
  maxWeightKg: number;
  icon: (color: string) => React.ReactNode;
}

const VEHICLES: VehicleOption[] = [
  { type: 'bike', title: '2 Wheeler', subtitle: 'Documents and small parcels', maxWeightKg: 20, icon: (c) => <Bike size={22} color={c} /> },
  { type: 'auto', title: '3 Wheeler', subtitle: 'Cartons and medium loads', maxWeightKg: 100, icon: (c) => <Package size={22} color={c} /> },
  { type: 'car', title: 'Car', subtitle: 'Boxed and fragile goods', maxWeightKg: 250, icon: (c) => <Car size={22} color={c} /> },
  { type: 'pickup', title: 'Pickup truck', subtitle: 'Bulky goods and furniture', maxWeightKg: 750, icon: (c) => <Truck size={22} color={c} /> },
];

interface Place {
  address: string;
  coordinates: Coordinates;
}

type Step = 'home' | 'vehicles' | 'details';
type QuoteState = { status: 'idle' } | { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; quotes: Partial<Record<VehicleType, PricingQuoteResult>> };

const EMPTY_STOP: StopDetails = { name: '', phone: '', unit: '' };

export default function CustomerHomeScreen() {
  const { session, user, onboardingStatus, signOut } = useAuth();
  const savedAddressBook = useSavedAddresses();
  const profileCity = onboardingStatus?.profile?.city ?? null;
  const myName = onboardingStatus?.profile?.full_name ?? '';
  const myPhone = normalizeIndianPhone(onboardingStatus?.profile?.phone ?? user?.phone ?? '') ?? '';

  const [navTab, setNavTab] = useState<CustomerNavigationTab>('dispatch');
  const [step, setStep] = useState<Step>('home');
  const [pickup, setPickup] = useState<Place | null>(null);
  const [dropoff, setDropoff] = useState<Place | null>(null);
  const [picker, setPicker] = useState<'pickup' | 'dropoff' | null>(null);
  /** After choosing a drop-off from "Where to?", open the pickup picker next if it is still empty. */
  const [continueToVehicles, setContinueToVehicles] = useState(false);
  const [vehicle, setVehicle] = useState<VehicleType>('bike');
  const [quotes, setQuotes] = useState<QuoteState>({ status: 'idle' });
  const [quoteAttempt, setQuoteAttempt] = useState(0);

  const [pickupDetails, setPickupDetails] = useState<StopDetails>(EMPTY_STOP);
  const [dropDetails, setDropDetails] = useState<StopDetails>(EMPTY_STOP);
  const [itemDetails, setItemDetails] = useState<ItemDetails>(DEFAULT_ITEM_DETAILS);
  const [note, setNote] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<BookingPaymentMethod>('cash');
  const [showReview, setShowReview] = useState(false);
  const [resumeReviewAfterSignIn, setResumeReviewAfterSignIn] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [showPackersMovers, setShowPackersMovers] = useState(false);
  const [movesRefreshKey, setMovesRefreshKey] = useState(0);
  const [ongoingCount, setOngoingCount] = useState(0);

  const vehicleConfig = VEHICLES.find((v) => v.type === vehicle) ?? VEHICLES[0];
  const selectedQuote = quotes.status === 'ready' ? quotes.quotes[vehicle] : undefined;

  // The sender is usually the customer: prefill once their profile is known, never over typed values.
  useEffect(() => {
    if (!myPhone) return;
    setPickupDetails((d) => (d.phone || d.name ? d : { ...d, name: myName, phone: myPhone }));
  }, [myName, myPhone]);

  // Server fares for every vehicle on this route. Nothing is shown until the server answers.
  useEffect(() => {
    if (!pickup || !dropoff) {
      setQuotes({ status: 'idle' });
      return;
    }
    let live = true;
    setQuotes({ status: 'loading' });
    Promise.all(VEHICLES.map((v) => api.getPricingQuote(pickup.coordinates, dropoff.coordinates, v.type)))
      .then((results) => {
        if (!live) return;
        const map: Partial<Record<VehicleType, PricingQuoteResult>> = {};
        for (const q of results) map[q.vehicle_type] = q;
        setQuotes({ status: 'ready', quotes: map });
      })
      .catch((err) => {
        if (live) setQuotes({ status: 'error', message: err instanceof ApiError ? err.message : 'Could not get fares.' });
      });
    return () => {
      live = false;
    };
  }, [pickup, dropoff, quoteAttempt]);

  // A smaller vehicle can't take a heavier weight band: fall back to the heaviest band it carries.
  useEffect(() => {
    if (WEIGHT_BAND_KG[itemDetails.weight_band] > vehicleConfig.maxWeightKg) {
      const fitting = (Object.keys(WEIGHT_BAND_KG) as ItemDetails['weight_band'][]).filter(
        (b) => WEIGHT_BAND_KG[b] <= vehicleConfig.maxWeightKg
      );
      setItemDetails((d) => ({ ...d, weight_band: fitting[fitting.length - 1] ?? 'lt_1kg' }));
    }
  }, [vehicleConfig.maxWeightKg, itemDetails.weight_band]);

  // Badge on the Orders tab: the customer's orders still in progress.
  useFocusEffect(
    useCallback(() => {
      if (!session) {
        setOngoingCount(0);
        return;
      }
      let live = true;
      api
        .listMyBookings('ongoing')
        .then((page) => live && setOngoingCount(page.bookings.length))
        .catch(() => undefined);
      return () => {
        live = false;
      };
    }, [session])
  );

  // Back from sign-in (and onboarding) with a draft: reopen the review so the customer can confirm.
  useEffect(() => {
    if (resumeReviewAfterSignIn && session && onboardingStatus?.onboarding_completed) {
      setResumeReviewAfterSignIn(false);
      setNavTab('dispatch');
      setStep('details');
      setShowReview(true);
    }
  }, [resumeReviewAfterSignIn, session, onboardingStatus]);

  useFocusEffect(
    useCallback(() => {
      if (!session) setResumeReviewAfterSignIn(false);
    }, [session])
  );

  // "Place order again" from an order's detail page: prefill route, contacts and vehicle.
  useFocusEffect(
    useCallback(() => {
      const order = takeReorderDraft();
      if (!order) return;
      setPickup({ address: order.pickup.address, coordinates: order.pickup.coordinates });
      setDropoff({ address: order.dropoff.address, coordinates: order.dropoff.coordinates });
      setPickupDetails({ name: order.sender_name, phone: order.sender_phone, unit: order.pickup.unit ?? '' });
      setDropDetails({ name: order.recipient_name, phone: order.recipient_phone, unit: order.dropoff.unit ?? '' });
      if (order.item) setItemDetails(order.item);
      setNote(order.driver_notes ?? '');
      setVehicle(order.vehicle_type);
      setNavTab('dispatch');
      setStep('vehicles');
    }, [])
  );

  const applySavedAddress = (target: 'pickup' | 'dropoff', saved: SavedAddress) => {
    const place = { address: saved.address, coordinates: { latitude: saved.latitude, longitude: saved.longitude } };
    const details = (prev: StopDetails): StopDetails => ({
      unit: saved.unit ?? '',
      name: saved.contact_name ?? prev.name,
      phone: saved.contact_phone ?? prev.phone,
    });
    if (target === 'pickup') {
      setPickup(place);
      setPickupDetails(details);
    } else {
      setDropoff(place);
      setDropDetails(details);
    }
  };

  const saveStopAddress = async (target: 'pickup' | 'dropoff', label: SavedAddressLabel) => {
    const place = target === 'pickup' ? pickup : dropoff;
    const d = target === 'pickup' ? pickupDetails : dropDetails;
    if (!place) return;
    await savedAddressBook.save({
      label,
      address: place.address,
      coordinates: place.coordinates,
      unit: d.unit,
      contactName: d.name,
      contactPhone: d.phone,
    });
  };

  const startBooking = (preset?: VehicleType) => {
    if (preset) setVehicle(preset);
    if (pickup && dropoff) {
      setStep('vehicles');
      return;
    }
    setContinueToVehicles(true);
    setPicker(dropoff ? 'pickup' : 'dropoff');
  };

  const onPlaceChosen = (address: string, coordinates: Coordinates) => {
    const target = picker;
    setPicker(null);
    if (!target) return;
    if (target === 'pickup') setPickup({ address, coordinates });
    else setDropoff({ address, coordinates });
    if (!continueToVehicles) return;
    const nextPickup = target === 'pickup' ? true : Boolean(pickup);
    const nextDrop = target === 'dropoff' ? true : Boolean(dropoff);
    if (nextPickup && nextDrop) {
      setContinueToVehicles(false);
      setStep('vehicles');
    } else {
      // Let the first modal close before opening the second.
      setTimeout(() => setPicker(nextPickup ? 'dropoff' : 'pickup'), 350);
    }
  };

  const swap = () => {
    setPickup(dropoff);
    setDropoff(pickup);
    setPickupDetails(dropDetails);
    setDropDetails(pickupDetails);
  };

  const formErrors = (): string[] => {
    const errors: string[] = [];
    if (!pickupDetails.name.trim()) errors.push('Add the sender name.');
    if (!isStopPhoneValid(pickupDetails.phone)) errors.push('Add a valid sender mobile number.');
    if (!dropDetails.name.trim()) errors.push('Add the receiver name.');
    if (!isStopPhoneValid(dropDetails.phone)) errors.push('Add a valid receiver mobile number.');
    if (!selectedQuote) errors.push('Wait for the fare to load.');
    return errors;
  };

  const openReview = () => {
    const errors = formErrors();
    if (errors.length > 0) {
      Alert.alert('A few details missing', errors.join('\n'));
      return;
    }
    setShowReview(true);
  };

  const confirmReview = () => {
    if (!session) {
      // Keep the draft on this screen; sign-in opens on top and returns here.
      setShowReview(false);
      setResumeReviewAfterSignIn(true);
      openSignIn();
      return;
    }
    placeBooking();
  };

  const resetDraft = () => {
    setStep('home');
    setDropoff(null);
    setDropDetails(EMPTY_STOP);
    setItemDetails(DEFAULT_ITEM_DETAILS);
    setNote('');
  };

  const placeBooking = async () => {
    if (!pickup || !dropoff || submitting) return;
    setSubmitting(true);
    try {
      const booking = await api.createBooking({
        pickup: { address: pickup.address, coordinates: pickup.coordinates, unit: pickupDetails.unit.trim() || undefined },
        dropoff: { address: dropoff.address, coordinates: dropoff.coordinates, unit: dropDetails.unit.trim() || undefined },
        vehicle_type: vehicle,
        parcel_size: parcelSizeForWeightBand(itemDetails.weight_band),
        sender_name: pickupDetails.name.trim(),
        sender_phone: normalizeIndianPhone(pickupDetails.phone) ?? pickupDetails.phone,
        recipient_name: dropDetails.name.trim(),
        recipient_phone: normalizeIndianPhone(dropDetails.phone) ?? dropDetails.phone,
        payment_method: paymentMethod,
        driver_notes: note.trim() || undefined,
        item: itemDetails,
        // Only reachable after the review sheet's checkbox is ticked.
        prohibited_items_accepted: true,
        prohibited_items_policy_version: PROHIBITED_ITEMS_POLICY_VERSION,
      });
      setShowReview(false);
      resetDraft();
      setOngoingCount((n) => n + 1);
      if (paymentMethod === 'online') {
        // The booking is saved but hidden from drivers until paid. Whatever happens in checkout, the
        // order screen shows the server's payment status and offers to pay or cancel.
        const paid = await payForBooking(booking.id);
        if (paid.kind === 'cancelled') {
          Alert.alert('Payment not completed', 'Your order is saved but not sent to drivers yet. Pay from the order screen, or cancel it there.');
        } else if (paid.kind !== 'paid') {
          Alert.alert('Payment', paid.message);
        }
      }
      router.push({ pathname: '/orders/[id]', params: { id: booking.id } });
    } catch (err) {
      Alert.alert(
        'Booking not placed',
        `${err instanceof ApiError ? err.message : 'Something went wrong.'}\n\nNothing was booked and you have not been charged. Please try again.`
      );
    } finally {
      setSubmitting(false);
    }
  };

  const reviewRows = useMemo(
    () => [
      { label: 'Vehicle', value: vehicleConfig.title },
      ...(selectedQuote
        ? [{ label: 'Distance', value: `${selectedQuote.distance_km.toFixed(1)} km · ~${selectedQuote.duration_mins} min` }]
        : []),
      { label: 'Item', value: GOODS_TYPE_LABEL[itemDetails.goods_type] },
      { label: 'Value of goods', value: VALUE_BAND_LABEL[itemDetails.value_band] },
      { label: 'Weight', value: WEIGHT_BAND_LABEL[itemDetails.weight_band] },
      ...(itemDetails.upright || itemDetails.fragile
        ? [
            {
              label: 'Handling',
              value: [itemDetails.upright && 'Keep upright', itemDetails.fragile && 'Fragile'].filter(Boolean).join(', '),
            },
          ]
        : []),
      ...(note.trim() ? [{ label: 'Note to driver', value: note.trim() }] : []),
      {
        label: 'Payment',
        value: paymentMethod === 'online' ? 'Pay online now' : paymentMethod === 'cash' ? 'Cash to the driver' : PAYMENT_LABEL.wallet,
      },
    ],
    [vehicleConfig.title, selectedQuote, itemDetails, note, paymentMethod]
  );

  // ---------------------------------------------------------------- header
  const header = (
    <View style={styles.header}>
      <View style={styles.brand}>
        <View style={styles.logoTile}>
          <Image source={require('../../assets/images/emblem.png')} style={styles.logo} contentFit="contain" />
        </View>
        <View>
          <Text style={styles.pretitle}>ATARASHI LOGISTICS</Text>
          <Text style={styles.city}>{profileCity ?? 'Parcel delivery'}</Text>
        </View>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={session ? 'Account' : 'Sign in'}
        style={styles.accountPill}
        onPress={() => {
          if (!session) {
            openSignIn();
            return;
          }
          const name = onboardingStatus?.profile?.full_name || user?.phone || 'Your account';
          Alert.alert(name, profileCity ? `City: ${profileCity}` : undefined, [
            { text: 'Close', style: 'cancel' },
            { text: 'Sign out', style: 'destructive', onPress: signOut },
          ]);
        }}
      >
        <User size={15} color={colors.textPrimary} />
        <Text style={styles.accountText}>
          {!session ? 'Sign in' : myName.split(' ')[0] || user?.phone?.replace('+91', '') || 'Account'}
        </Text>
      </Pressable>
    </View>
  );

  // ---------------------------------------------------------------- step: home
  const homeStep = (
    <View style={styles.section}>
      <TouchableOpacity
        style={styles.searchBar}
        activeOpacity={0.88}
        onPress={() => startBooking()}
        accessibilityRole="button"
        accessibilityLabel="Where do you want to deliver?"
      >
        <View style={styles.searchIcon}>
          <Search size={18} color={colors.primaryDark} />
        </View>
        <View style={styles.flex}>
          <Text style={styles.searchTitle}>Where do you want to deliver?</Text>
          <Text style={styles.searchSub}>Search an address or pick it on the map</Text>
        </View>
        <ArrowRight size={16} color={colors.textSecondary} />
      </TouchableOpacity>

      <Text style={styles.sectionHeading}>SEND WITH</Text>
      {VEHICLES.map((v) => (
        <NeomorphCard key={v.type} style={styles.serviceCard} onPress={() => startBooking(v.type)}>
          <View style={styles.serviceIcon}>{v.icon(colors.primaryDark)}</View>
          <View style={styles.flex}>
            <Text style={styles.serviceTitle}>{v.title}</Text>
            <Text style={styles.serviceSub}>
              {v.subtitle} · up to {v.maxWeightKg} kg
            </Text>
          </View>
          <ChevronRight size={18} color={colors.textSecondary} />
        </NeomorphCard>
      ))}
      <NeomorphCard style={styles.serviceCard} onPress={() => setShowPackersMovers(true)}>
        <View style={styles.serviceIcon}>
          <Building2 size={22} color={colors.primaryDark} />
        </View>
        <View style={styles.flex}>
          <Text style={styles.serviceTitle}>House shifting</Text>
          <Text style={styles.serviceSub}>Packers & Movers · get a quote</Text>
        </View>
        <ChevronRight size={18} color={colors.textSecondary} />
      </NeomorphCard>

      {savedAddressBook.addresses.length > 0 ? (
        <>
          <Text style={styles.sectionHeading}>SAVED ADDRESSES</Text>
          <View style={styles.savedRow}>
            {savedAddressBook.addresses.slice(0, 3).map((saved) => (
              <TouchableOpacity
                key={saved.id}
                style={styles.savedTile}
                activeOpacity={0.82}
                accessibilityRole="button"
                accessibilityLabel={`Deliver to ${saved.label}: ${saved.address}`}
                onPress={() => {
                  applySavedAddress('dropoff', saved);
                  if (pickup) setStep('vehicles');
                  else {
                    setContinueToVehicles(true);
                    setPicker('pickup');
                  }
                }}
              >
                {saved.label === 'Home' ? (
                  <Home size={14} color={colors.primaryDark} />
                ) : saved.label === 'Shop' ? (
                  <Building2 size={14} color={colors.primaryDark} />
                ) : (
                  <MapPin size={14} color={colors.primaryDark} />
                )}
                <Text style={styles.savedTitle}>{saved.label}</Text>
                <Text style={styles.savedSub} numberOfLines={1}>
                  {saved.address.split(',')[0]}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        </>
      ) : null}
    </View>
  );

  // ---------------------------------------------------------------- route card (vehicles + details)
  const routeCard = (
    <NeomorphCard style={styles.routeCard}>
      <TouchableOpacity style={styles.stopRow} activeOpacity={0.8} onPress={() => setPicker('pickup')}>
        <View style={styles.stopIcon}>
          <ArrowUp size={14} color={colors.onDark} />
        </View>
        <View style={styles.flex}>
          <Text style={styles.stopLabel}>PICKUP</Text>
          <Text style={[styles.stopAddress, !pickup && styles.placeholder]} numberOfLines={2}>
            {pickup?.address ?? 'Choose pickup point'}
          </Text>
        </View>
        <Text style={styles.changeLink}>Change</Text>
      </TouchableOpacity>
      <View style={styles.routeDivider}>
        <View style={styles.routeLine} />
        <TouchableOpacity
          onPress={swap}
          style={styles.swapBtn}
          accessibilityRole="button"
          accessibilityLabel="Swap pickup and drop-off"
          disabled={!pickup && !dropoff}
        >
          <ArrowUpDown size={13} color={colors.primaryDark} />
        </TouchableOpacity>
        <View style={styles.routeLine} />
      </View>
      <TouchableOpacity style={styles.stopRow} activeOpacity={0.8} onPress={() => setPicker('dropoff')}>
        <View style={[styles.stopIcon, styles.stopIconDrop]}>
          <ArrowDown size={14} color={colors.onDark} />
        </View>
        <View style={styles.flex}>
          <Text style={styles.stopLabel}>DROP-OFF</Text>
          <Text style={[styles.stopAddress, !dropoff && styles.placeholder]} numberOfLines={2}>
            {dropoff?.address ?? 'Choose drop-off point'}
          </Text>
        </View>
        <Text style={styles.changeLink}>Change</Text>
      </TouchableOpacity>
    </NeomorphCard>
  );

  const subHeader = (title: string, subtitle: string, onBack: () => void) => (
    <View style={styles.subHeader}>
      <TouchableOpacity style={styles.backBtn} onPress={onBack} accessibilityRole="button" accessibilityLabel="Back">
        <ArrowLeft size={20} color={colors.textPrimary} />
      </TouchableOpacity>
      <View style={styles.flex}>
        <Text style={styles.subTitle}>{title}</Text>
        <Text style={styles.subSubtitle} numberOfLines={1}>
          {subtitle}
        </Text>
      </View>
    </View>
  );

  // ---------------------------------------------------------------- step: vehicles
  const vehiclesStep = (
    <View style={styles.section}>
      {subHeader(
        'Choose a vehicle',
        selectedQuote ? `${selectedQuote.distance_km.toFixed(1)} km · ~${selectedQuote.duration_mins} min` : 'Fares come from Atarashi',
        () => setStep('home')
      )}
      {routeCard}

      {quotes.status === 'loading' ? (
        <ActivityIndicator style={styles.loader} color={colors.textPrimary} />
      ) : quotes.status === 'error' ? (
        <NeomorphCard style={styles.card}>
          <Text style={styles.errorText}>{quotes.message}</Text>
          <PillButton
            title="Try again"
            variant="outline"
            size="sm"
            icon={<RotateCcw size={15} color={colors.textPrimary} />}
            onPress={() => setQuoteAttempt((n) => n + 1)}
          />
        </NeomorphCard>
      ) : quotes.status === 'ready' ? (
        VEHICLES.map((v) => {
          const q = quotes.quotes[v.type];
          const selected = v.type === vehicle;
          return (
            <TouchableOpacity
              key={v.type}
              activeOpacity={0.88}
              onPress={() => setVehicle(v.type)}
              style={[styles.vehicleCard, selected && styles.vehicleCardSelected]}
              accessibilityRole="radio"
              accessibilityState={{ selected }}
            >
              <View style={[styles.vehicleIcon, selected && styles.vehicleIconSelected]}>
                {v.icon(selected ? colors.onDark : colors.textPrimary)}
              </View>
              <View style={styles.flex}>
                <Text style={styles.vehicleTitle}>{v.title}</Text>
                <Text style={styles.vehicleSub}>Up to {v.maxWeightKg} kg</Text>
              </View>
              <Text style={styles.vehicleFare}>{q ? formatPaise(q.fare_paise) : '--'}</Text>
              {selected ? <Check size={16} color={colors.textPrimary} /> : null}
            </TouchableOpacity>
          );
        })
      ) : (
        <Text style={styles.muted}>Choose both points to see fares.</Text>
      )}

      <PillButton
        title={selectedQuote ? `Continue · ${formatPaise(selectedQuote.fare_paise)}` : 'Continue'}
        variant="dark"
        size="lg"
        disabled={!selectedQuote}
        icon={<ArrowRight size={17} color={colors.onDark} />}
        onPress={() => setStep('details')}
      />
    </View>
  );

  // ---------------------------------------------------------------- step: details
  const detailsStep = (
    <View style={styles.section}>
      {subHeader('Booking details', `${vehicleConfig.title}${selectedQuote ? ` · ${formatPaise(selectedQuote.fare_paise)}` : ''}`, () =>
        setStep('vehicles')
      )}
      <StopDetailsCard
        role="pickup"
        address={pickup?.address ?? ''}
        details={pickupDetails}
        onChange={setPickupDetails}
        savedAddresses={savedAddressBook.addresses}
        onApplySaved={(saved) => applySavedAddress('pickup', saved)}
        onSaveAddress={session ? (label) => saveStopAddress('pickup', label) : undefined}
        myName={myName}
        myPhone={myPhone}
      />
      <StopDetailsCard
        role="dropoff"
        address={dropoff?.address ?? ''}
        details={dropDetails}
        onChange={setDropDetails}
        savedAddresses={savedAddressBook.addresses}
        onApplySaved={(saved) => applySavedAddress('dropoff', saved)}
        onSaveAddress={session ? (label) => saveStopAddress('dropoff', label) : undefined}
      />
      <ItemDetailsCard value={itemDetails} onChange={setItemDetails} maxWeightKg={vehicleConfig.maxWeightKg} />
      <NeomorphCard style={styles.card}>
        <Text style={styles.cardHeading}>NOTE TO DRIVER</Text>
        <Input
          value={note}
          onChangeText={setNote}
          placeholder="e.g. Call before reaching, use the service lift"
          maxLength={500}
          multiline
          helperText={`${note.length}/500`}
          prefix={<FileText size={16} color={colors.textMuted} />}
        />
      </NeomorphCard>
      <NeomorphCard style={styles.card}>
        <Text style={styles.cardHeading}>PAYMENT</Text>
        <PaymentMethodPicker
          value={paymentMethod}
          onChange={setPaymentMethod}
          farePaise={selectedQuote?.fare_paise ?? null}
          signedIn={Boolean(session)}
        />
        {selectedQuote ? (
          <View style={styles.totalRow}>
            <Text style={styles.totalLabel}>Estimated fare</Text>
            <Text style={styles.totalValue}>{formatPaise(selectedQuote.fare_paise)}</Text>
          </View>
        ) : null}
      </NeomorphCard>
      <PillButton
        title="Review booking"
        variant="dark"
        size="lg"
        icon={<ArrowRight size={17} color={colors.onDark} />}
        onPress={openReview}
      />
    </View>
  );

  const showNav = navTab !== 'dispatch' || step === 'home';

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
      {header}
      <ScrollView
        contentContainerStyle={[styles.scroll, { paddingBottom: showNav ? 120 : 40 }]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {navTab === 'dispatch' && step === 'home' && homeStep}
        {navTab === 'dispatch' && step === 'vehicles' && vehiclesStep}
        {navTab === 'dispatch' && step === 'details' && detailsStep}
        {navTab === 'activity' && (
          <View>
            <MovesSection refreshKey={movesRefreshKey} />
            <OrderHistoryTab signedIn={Boolean(session)} onSignIn={openSignIn} />
          </View>
        )}
        {navTab === 'saved_places' && (
          <SavedPlacesTab
            signedIn={savedAddressBook.signedIn}
            addresses={savedAddressBook.addresses}
            loading={savedAddressBook.loading}
            error={savedAddressBook.error}
            onRetry={savedAddressBook.refresh}
            onDelete={savedAddressBook.remove}
            onSignIn={openSignIn}
            onUse={(saved, as) => {
              applySavedAddress(as, saved);
              setNavTab('dispatch');
              setStep(as === 'dropoff' && pickup ? 'vehicles' : 'home');
            }}
          />
        )}
        {navTab === 'wallet' &&
          (session ? (
            <WalletTab />
          ) : (
            <NeomorphCard style={styles.card}>
              <Text style={styles.cardHeading}>WALLET</Text>
              <Text style={styles.muted}>Sign in to see your wallet balance and history.</Text>
              <PillButton title="Sign in" variant="dark" size="sm" onPress={openSignIn} />
            </NeomorphCard>
          ))}
      </ScrollView>

      {showNav ? (
        <BottomNavigationBar
          activeTab={navTab}
          onTabChange={setNavTab}
          onCenterFabPress={() => {
            setNavTab('dispatch');
            startBooking();
          }}
          activeOrderCount={ongoingCount}
        />
      ) : null}

      <ReviewBookingSheet
        visible={showReview}
        onClose={() => setShowReview(false)}
        pickup={{ address: pickup?.address ?? '', ...pickupDetails }}
        dropoff={{ address: dropoff?.address ?? '', ...dropDetails }}
        rows={reviewRows}
        fareLabel={selectedQuote ? formatPaise(selectedQuote.fare_paise) : '--'}
        signedIn={Boolean(session)}
        submitting={submitting}
        onConfirm={confirmReview}
      />

      <LocationPickerModal
        visible={picker !== null}
        target={picker ?? 'dropoff'}
        initialAddress={(picker === 'pickup' ? pickup?.address : dropoff?.address) ?? ''}
        initialCoords={
          (picker === 'pickup' ? pickup?.coordinates : dropoff?.coordinates) ??
          pickup?.coordinates ??
          dropoff?.coordinates ??
          cityCenter(profileCity)
        }
        onClose={() => {
          setPicker(null);
          setContinueToVehicles(false);
        }}
        onConfirm={onPlaceChosen}
      />

      <PackersMoversModal
        visible={showPackersMovers}
        onClose={() => setShowPackersMovers(false)}
        pickupAddress={pickup?.address ?? ''}
        dropAddress={dropoff?.address ?? ''}
        onBookingConfirmed={(move) => {
          setShowPackersMovers(false);
          setMovesRefreshKey((k) => k + 1);
          setNavTab('activity');
          Alert.alert(
            'Request sent',
            `Your house shifting request for ${move.move_date} is with our team. They will send the final quote (estimate ₹${Math.round(
              move.estimate_paise / 100
            ).toLocaleString('en-IN')}) in the Orders tab. Nothing is charged until you accept it.`
          );
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  flex: { flex: 1 },
  scroll: { paddingHorizontal: spacing.md, paddingTop: spacing.sm },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
  },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  logoTile: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  logo: { width: 28, height: 28 },
  pretitle: { fontSize: 10, fontWeight: '800', color: colors.textSecondary, letterSpacing: 1 },
  city: { fontSize: sizes.base, fontWeight: '800', color: colors.textPrimary },
  accountPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  accountText: { fontSize: 13, fontWeight: '700', color: colors.textPrimary },
  section: { gap: 12 },
  sectionHeading: { fontSize: 11, fontWeight: '800', color: colors.textSecondary, letterSpacing: 1, marginTop: 8 },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  searchIcon: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchTitle: { fontSize: 15, fontWeight: '800', color: colors.textPrimary },
  searchSub: { fontSize: 12, color: colors.textSecondary, marginTop: 2 },
  serviceCard: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: radius.lg },
  serviceIcon: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  serviceTitle: { fontSize: 15, fontWeight: '800', color: colors.textPrimary },
  serviceSub: { fontSize: 12, color: colors.textSecondary, marginTop: 2 },
  savedRow: { flexDirection: 'row', gap: 8 },
  savedTile: {
    flex: 1,
    padding: 10,
    gap: 4,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  savedTitle: { fontSize: 13, fontWeight: '800', color: colors.textPrimary },
  savedSub: { fontSize: 11, color: colors.textSecondary },
  subHeader: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  backBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  subTitle: { fontSize: 18, fontWeight: '800', color: colors.textPrimary },
  subSubtitle: { fontSize: 12, color: colors.textSecondary },
  routeCard: { padding: 14, borderRadius: radius.lg },
  stopRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  stopIcon: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: colors.dark,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stopIconDrop: { backgroundColor: colors.error },
  stopLabel: { fontSize: 10, fontWeight: '800', color: colors.textSecondary, letterSpacing: 1 },
  stopAddress: { fontSize: 14, fontWeight: '600', color: colors.textPrimary, marginTop: 2 },
  placeholder: { color: colors.textMuted },
  changeLink: { fontSize: 12, fontWeight: '700', color: colors.textSecondary },
  routeDivider: { flexDirection: 'row', alignItems: 'center', gap: 8, marginVertical: 6, paddingLeft: 34 },
  routeLine: { flex: 1, height: 1, backgroundColor: colors.border },
  swapBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  loader: { marginVertical: spacing.lg },
  card: { padding: spacing.md, gap: 10, borderRadius: radius.lg },
  cardHeading: { fontSize: 11, fontWeight: '800', color: colors.textSecondary, letterSpacing: 1 },
  errorText: { fontSize: 14, color: colors.error, fontWeight: '600' },
  muted: { fontSize: 13, color: colors.textSecondary },
  vehicleCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1.5,
    borderColor: colors.border,
  },
  vehicleCardSelected: { borderColor: colors.dark },
  vehicleIcon: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  vehicleIconSelected: { backgroundColor: colors.dark },
  vehicleTitle: { fontSize: 15, fontWeight: '800', color: colors.textPrimary },
  vehicleSub: { fontSize: 12, color: colors.textSecondary, marginTop: 2 },
  vehicleFare: { fontSize: 16, fontWeight: '800', color: colors.textPrimary },
  payTitle: { fontSize: 15, fontWeight: '800', color: colors.textPrimary },
  totalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: colors.borderSubtle,
  },
  totalLabel: { fontSize: 14, fontWeight: '800', color: colors.textPrimary },
  totalValue: { fontSize: 16, fontWeight: '800', color: colors.textPrimary },
});
