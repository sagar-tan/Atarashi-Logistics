/**
 * packers-movers-modal.tsx
 * Production-Grade 3-Step House Shifting Flow Modal for Atarashi Logistics.
 * Modeled directly on Porter's battle-tested shifting workflow.
 *
 * Strict Neomorphic Light Mode:
 * - Canvas: Chalk (#F4F7F4)
 * - Elevated white cards (#FFFFFF) with dual soft shadows
 * - Vibrant light mint green (#6EE787 / #5EDB79) accents
 * - High-contrast rich charcoal (#111813)
 * - Capsule pill buttons (borderRadius: 9999)
 * - Strictly ZERO glassmorphism.
 *
 * Strict Financial Invariant:
 * - All monetary values are integer PAISE (100 paise = ₹1.00).
 * - Prices come from the API (/v1/moves/options and /v1/moves/estimate). This screen never computes a fare.
 *   Submitting creates a real move request; ops then send the final quote.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  moveItemCatalog,
  type MoveAccess,
  type MoveEstimate,
  type MoveEstimateInput,
  type MoveOptions,
  type MovePaymentMethod,
} from '@atarashi/domain';
import {
  ActivityIndicator,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Armchair,
  ArrowLeft,
  Bed,
  Boxes,
  Building,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  CircleAlert,
  CircleHelp,
  Clock,
  Info,
  MapPin,
  Minus,
  Package,
  Plus,
  RotateCcw,
  Search,
  ShieldCheck,
  Sparkles,
  Truck,
  Utensils,
  X,
} from 'lucide-react-native';

import { movesApi, type MoveView } from '@/lib/api';
import { theme } from '@/theme/theme';

const { colors, radius, shadows } = theme;

// ==========================================
// TYPES & INTERFACES
// ==========================================

export type BuildingAccessibility = MoveAccess;

export type FloorOption =
  | 'Ground Floor'
  | '1st Floor'
  | '2nd Floor'
  | '3rd Floor'
  | '4th Floor'
  | '5th+ Floor';

export type InventoryCategory = 'hall' | 'bedroom' | 'kitchen' | 'others';

export type PackingOption = 'superior' | 'none';

export type TimeOfDay = 'morning' | 'afternoon' | 'evening';

export interface CatalogItem {
  id: string;
  name: string;
  category: InventoryCategory;
  subtitle: string;
  tag?: string;
  weightKg: number;
  isFragile?: boolean;
  needsDismantling?: boolean;
}

export interface SelectedItemSummary {
  id: string;
  name: string;
  category: InventoryCategory;
  quantity: number;
  weightKg: number;
}

export interface PackersMoversModalProps {
  visible: boolean;
  onClose: () => void;
  pickupAddress: string;
  dropAddress: string;
  /** Called with the move request the API created (status 'requested'). */
  onBookingConfirmed: (move: MoveView) => void;
}

// ==========================================
// STATIC CATALOG & CONFIGURATION
// ==========================================

/** Item list shared with the API, which accepts only these ids. */
export const SHIFTING_CATALOG: CatalogItem[] = moveItemCatalog.map((i) => ({
  id: i.id,
  name: i.name,
  category: i.category,
  subtitle: i.subtitle,
  tag: i.tag,
  weightKg: i.weight_kg,
  isFragile: i.fragile,
  needsDismantling: i.needs_dismantling,
}));

const FLOOR_OPTIONS: FloorOption[] = [
  'Ground Floor',
  '1st Floor',
  '2nd Floor',
  '3rd Floor',
  '4th Floor',
  '5th+ Floor',
];

/** Floor chip -> the number the API expects (0 = ground, 5 = 5th or above). */
const floorNumber = (f: FloorOption) => FLOOR_OPTIONS.indexOf(f);

/** One-hour pickup slots by start hour (IST). Which ones are open on a date comes from the API. */
const TIME_SLOTS: Record<TimeOfDay, number[]> = {
  morning: [8, 9, 10, 11],
  afternoon: [12, 13, 14, 15],
  evening: [16, 17, 18],
};

const hourLabel = (h: number) => `${((h + 11) % 12) + 1}:00 ${h < 12 ? 'AM' : 'PM'}`;
const slotLabel = (h: number) => `${hourLabel(h)} - ${hourLabel(h + 1)}`;
const rupees = (paise: number) => `₹${Math.round(paise / 100).toLocaleString('en-IN')}`;

const MIN_ADDRESS_LENGTH = 10;

function buildFaqs(opts: MoveOptions | null) {
  const packing = opts ? rupees(opts.addons.packing_superior_paise) : 'a fixed fee';
  const stair = opts ? rupees(opts.stair_per_floor_paise) : 'a fixed fee';
  const cancelHours = opts?.free_cancel_hours ?? 24;
  const share = opts ? `${opts.booking_amount_bps / 100}%` : 'a small share';
  const min = opts ? rupees(opts.booking_amount_min_paise) : '';
  const max = opts ? rupees(opts.booking_amount_max_paise) : '';
  return [
    {
      question: 'How is the shifting price worked out?',
      answer:
        'The app shows an estimate from the date, the number of items, floors without a lift and the services you pick. Our team then reviews your request and sends the final quote. You only pay once you accept that quote.',
    },
    {
      question: `What is included in Superior Multi-Layer packing (${packing})?`,
      answer:
        'Bubble wrap for electronics, 3-ply corrugated sheets for wooden furniture, foam edge protectors and stretch film.',
    },
    {
      question: 'What if my building does not have a lift?',
      answer: `Items carried by stairs cost ${stair} per floor, at each end without a lift. For buildings taller than 5 floors our team adjusts the quote.`,
    },
    {
      question: 'Is there a booking amount?',
      answer: opts && opts.booking_amount_max_paise === 0
        ? 'No booking amount is needed right now. You pay after the move.'
        : opts
        ? `Yes. When you accept the final quote, a booking amount of ${share} of the quote (between ${min} and ${max}) is paid from your Atarashi wallet. It counts towards your bill, and the rest is paid after the move.`
        : 'Yes. When you accept the final quote, a small booking amount is paid from your Atarashi wallet. It counts towards your bill, and the rest is paid after the move.',
    },
    {
      question: 'Can I pay in cash?',
      answer: opts?.city?.cash_on_delivery_enabled
        ? `Yes, in ${opts.city.name} you can choose to pay the whole bill in cash after the move. There is no booking amount with cash.`
        : 'Cash payment is not available in this city right now. You can pay the booking amount from your wallet and the rest after the move.',
    },
    {
      question: 'Can I cancel?',
      answer: `Yes, from the Activity tab until the move starts. If you cancel at least ${cancelHours} hours before your slot, any booking amount you paid goes back to your wallet. Cancelling later keeps the booking amount. If we cancel, you always get it back.`,
    },
  ];
}

function dateChipLabels(isoDate: string, index: number) {
  const d = new Date(`${isoDate}T00:00:00Z`);
  const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const dayName = dayNames[d.getUTCDay()];
  return {
    dayLabel: index === 0 && isToday(isoDate) ? 'Today' : isTomorrow(isoDate) ? 'Tomorrow' : dayName,
    dateNum: d.getUTCDate(),
    monthName: monthNames[d.getUTCMonth()],
  };
}

/** Today's date in India as YYYY-MM-DD (the API's calendar). */
function istToday() {
  return new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 10);
}
function isToday(isoDate: string) {
  return isoDate === istToday();
}
function isTomorrow(isoDate: string) {
  const t = new Date(`${istToday()}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + 1);
  return isoDate === t.toISOString().slice(0, 10);
}

function newRequestId() {
  return `pm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

// ==========================================
// COMPONENT IMPLEMENTATION
// ==========================================

export function PackersMoversModal({
  visible,
  onClose,
  pickupAddress,
  dropAddress,
  onBookingConfirmed,
}: PackersMoversModalProps) {
  const insets = useSafeAreaInsets();

  // Workflow Step: 1 = Moving details, 2 = Add items, 3 = Schedule & Review
  const [currentStep, setCurrentStep] = useState<1 | 2 | 3>(1);

  // Step 1: Moving details state (no made-up defaults: the customer types their own addresses)
  const [pickupAddr, setPickupAddr] = useState(pickupAddress || '');
  const [dropAddr, setDropAddr] = useState(dropAddress || '');
  const [pickupFloor, setPickupFloorRaw] = useState<FloorOption>('Ground Floor');
  const [dropFloor, setDropFloorRaw] = useState<FloorOption>('Ground Floor');
  const [pickupAccessibility, setPickupAccessibility] =
    useState<BuildingAccessibility>('ground_floor');
  const [dropAccessibility, setDropAccessibility] =
    useState<BuildingAccessibility>('ground_floor');
  const [step1Error, setStep1Error] = useState<string | null>(null);

  // Picking an upper floor while "Ground floor" access is selected switches access to "Lift available".
  const setPickupFloor = (f: FloorOption) => {
    setPickupFloorRaw(f);
    if (f !== 'Ground Floor' && pickupAccessibility === 'ground_floor') setPickupAccessibility('lift');
  };
  const setDropFloor = (f: FloorOption) => {
    setDropFloorRaw(f);
    if (f !== 'Ground Floor' && dropAccessibility === 'ground_floor') setDropAccessibility('lift');
  };

  // Step 2: Inventory Catalog state
  const [activeCategory, setActiveCategory] = useState<InventoryCategory>('hall');
  const [searchQuery, setSearchQuery] = useState('');
  const [itemQuantities, setItemQuantities] = useState<Record<string, number>>({});

  // Step 3: Schedule state. Dates, prices and open slots come from the API.
  const [options, setOptions] = useState<MoveOptions | null>(null);
  // Served city. null until the first options response picks the default open city.
  const [cityId, setCityId] = useState<string | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<MovePaymentMethod>('wallet');
  const [optionsError, setOptionsError] = useState<string | null>(null);
  const [optionsLoading, setOptionsLoading] = useState(false);
  const [optionsAttempt, setOptionsAttempt] = useState(0);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [selectedTimeOfDay, setSelectedTimeOfDay] = useState<TimeOfDay>('morning');
  const [selectedHour, setSelectedHour] = useState<number | null>(null);
  const [packingOption, setPackingOption] = useState<PackingOption>('superior');
  const [unpackingAddon, setUnpackingAddon] = useState(false);
  const [dismantlingAddon, setDismantlingAddon] = useState(false);

  // Server estimate for the current choices
  const [estimate, setEstimate] = useState<MoveEstimate | null>(null);
  const [estimateError, setEstimateError] = useState<string | null>(null);
  const [estimateLoading, setEstimateLoading] = useState(false);
  const [estimateAttempt, setEstimateAttempt] = useState(0);

  // Help & FAQs state
  const [faqModalVisible, setFaqModalVisible] = useState(false);
  const [expandedFaq, setExpandedFaq] = useState<number | null>(0);

  // Booking submission state
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const submittingRef = useRef(false);
  // One id per booking attempt, so a retried submit cannot create a second move.
  const requestIdRef = useRef(newRequestId());

  const faqs = useMemo(() => buildFaqs(options), [options]);
  const openSlots = useMemo(
    () => options?.dates.find((d) => d.date === selectedDate)?.slot_start_hours ?? [],
    [options, selectedDate]
  );

  // Load dates and prices when the modal opens (and on retry).
  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    setOptionsLoading(true);
    setOptionsError(null);
    movesApi
      .options(cityId ?? undefined)
      .then((o) => {
        if (cancelled) return;
        setOptions(o);
        if (!cityId && o.city) setCityId(o.city.id);
        // Cash can be switched off per city: fall back to wallet when it is.
        if (!o.city?.cash_on_delivery_enabled) setPaymentMethod('wallet');
        setSelectedDate((prev) => (prev && o.dates.some((d) => d.date === prev) ? prev : o.dates[0]?.date ?? null));
      })
      .catch((e: Error) => !cancelled && setOptionsError(e.message))
      .finally(() => !cancelled && setOptionsLoading(false));
    return () => {
      cancelled = true;
    };
    // cityId is read on purpose: picking a city reloads that city's dates and prices.
  }, [visible, optionsAttempt, cityId]);

  // Keep the chosen slot valid for the chosen date.
  useEffect(() => {
    if (openSlots.length === 0) {
      setSelectedHour(null);
      return;
    }
    setSelectedHour((prev) => {
      if (prev != null && openSlots.includes(prev)) return prev;
      const inPeriod = TIME_SLOTS[selectedTimeOfDay].find((h) => openSlots.includes(h));
      return inPeriod ?? openSlots[0];
    });
  }, [openSlots, selectedTimeOfDay]);

  // ==========================================
  // INVENTORY CALCULATIONS
  // ==========================================

  const selectedItemsList: SelectedItemSummary[] = useMemo(() => {
    return SHIFTING_CATALOG.filter((item) => (itemQuantities[item.id] || 0) > 0).map(
      (item) => ({
        id: item.id,
        name: item.name,
        category: item.category,
        quantity: itemQuantities[item.id] || 0,
        weightKg: item.weightKg,
      })
    );
  }, [itemQuantities]);

  const totalItemsCount = useMemo(() => {
    return selectedItemsList.reduce((acc, curr) => acc + curr.quantity, 0);
  }, [selectedItemsList]);

  // Count items per category for badge
  const categoryCounts = useMemo(() => {
    const counts: Record<InventoryCategory, number> = {
      hall: 0,
      bedroom: 0,
      kitchen: 0,
      others: 0,
    };
    selectedItemsList.forEach((item) => {
      counts[item.category] = (counts[item.category] || 0) + item.quantity;
    });
    return counts;
  }, [selectedItemsList]);

  // Filtered items in Step 2
  const visibleItems = useMemo(() => {
    let list = SHIFTING_CATALOG;
    if (searchQuery.trim().length > 0) {
      const q = searchQuery.toLowerCase();
      return list.filter(
        (i) =>
          i.name.toLowerCase().includes(q) ||
          i.subtitle.toLowerCase().includes(q) ||
          (i.tag && i.tag.toLowerCase().includes(q))
      );
    }
    return list.filter((i) => i.category === activeCategory);
  }, [activeCategory, searchQuery]);

  // ==========================================
  // SERVER ESTIMATE
  // ==========================================

  const estimateInput: MoveEstimateInput | null = useMemo(() => {
    if (!selectedDate || !cityId || selectedItemsList.length === 0) return null;
    return {
      city_id: cityId,
      pickup: { address: pickupAddr.trim(), floor: floorNumber(pickupFloor), access: pickupAccessibility },
      drop: { address: dropAddr.trim(), floor: floorNumber(dropFloor), access: dropAccessibility },
      items: selectedItemsList.map((i) => ({ item_id: i.id, quantity: i.quantity })),
      move_date: selectedDate,
      packing: packingOption,
      unpacking: unpackingAddon,
      carpentry: dismantlingAddon,
    };
  }, [
    selectedDate,
    cityId,
    selectedItemsList,
    pickupAddr,
    pickupFloor,
    pickupAccessibility,
    dropAddr,
    dropFloor,
    dropAccessibility,
    packingOption,
    unpackingAddon,
    dismantlingAddon,
  ]);
  const estimateKey = estimateInput ? JSON.stringify(estimateInput) : null;

  // Re-price on step 3 whenever a choice changes (debounced so quick taps send one request).
  useEffect(() => {
    if (!visible || currentStep !== 3 || !estimateKey) return;
    let cancelled = false;
    setEstimateLoading(true);
    setEstimateError(null);
    const timer = setTimeout(() => {
      movesApi
        .estimate(JSON.parse(estimateKey) as MoveEstimateInput)
        .then((e) => !cancelled && setEstimate(e))
        .catch((e: Error) => {
          if (cancelled) return;
          setEstimate(null);
          setEstimateError(e.message);
        })
        .finally(() => !cancelled && setEstimateLoading(false));
    }, 350);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [visible, currentStep, estimateKey, estimateAttempt]);

  // Only an estimate for exactly the current choices may be shown as the price.
  const estimateIsCurrent = !!estimate && !estimateLoading && !estimateError;
  const canSubmit = estimateIsCurrent && selectedHour != null && !isSubmitting;

  // ==========================================
  // EVENT HANDLERS
  // ==========================================

  const handleBack = () => {
    if (isSubmitting) return;
    if (currentStep === 1) {
      onClose();
    } else if (currentStep === 2) {
      setCurrentStep(1);
    } else if (currentStep === 3) {
      setCurrentStep(2);
    }
  };

  const step1Valid = () => {
    if (!cityId || !options?.city) {
      setStep1Error('Choose your city first.');
      return false;
    }
    if (pickupAddr.trim().length < MIN_ADDRESS_LENGTH || dropAddr.trim().length < MIN_ADDRESS_LENGTH) {
      setStep1Error('Enter the full pickup and drop addresses, including flat or house number.');
      return false;
    }
    setStep1Error(null);
    return true;
  };

  const goToStep = (step: 1 | 2 | 3) => {
    if (step > 1 && !step1Valid()) {
      setCurrentStep(1);
      return;
    }
    if (step === 3 && totalItemsCount === 0) return;
    setCurrentStep(step);
  };

  const handleUpdateItemQuantity = (id: string, delta: number) => {
    setItemQuantities((prev) => {
      const current = prev[id] || 0;
      const next = Math.min(50, Math.max(0, current + delta));
      const updated = { ...prev };
      if (next === 0) {
        delete updated[id];
      } else {
        updated[id] = next;
      }
      return updated;
    });
  };

  const resetForm = () => {
    setCurrentStep(1);
    setItemQuantities({});
    setEstimate(null);
    setSubmitError(null);
    requestIdRef.current = newRequestId();
  };

  const handleConfirmBooking = async () => {
    if (submittingRef.current || !estimateInput || selectedHour == null || !estimateIsCurrent) return;
    submittingRef.current = true;
    setIsSubmitting(true);
    setSubmitError(null);
    try {
      const move = await movesApi.create({
        ...estimateInput,
        slot_start_hour: selectedHour,
        payment_method: paymentMethod,
        client_request_id: requestIdRef.current,
      });
      resetForm();
      onBookingConfirmed(move);
    } catch (e) {
      setSubmitError(e instanceof Error ? e.message : 'Could not send your request. Try again.');
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  // House size estimation hint
  const homeSizeEstimate = useMemo(() => {
    if (totalItemsCount <= 3) return 'Few items • Tata Ace mini';
    if (totalItemsCount <= 8) return '1 BHK equivalent • 8ft Truck';
    if (totalItemsCount <= 16) return '2 BHK equivalent • 14ft Tata 407';
    return '3+ BHK equivalent • 17ft Closed Container';
  }, [totalItemsCount]);

  // ==========================================
  // RENDER HELPERS
  // ==========================================

  const renderCategoryIcon = (cat: InventoryCategory, color: string) => {
    switch (cat) {
      case 'hall':
        return <Armchair size={16} color={color} />;
      case 'bedroom':
        return <Bed size={16} color={color} />;
      case 'kitchen':
        return <Utensils size={16} color={color} />;
      case 'others':
        return <Boxes size={16} color={color} />;
    }
  };

  // ==========================================
  // STEP 1: MOVING DETAILS
  // ==========================================
  const renderStep1MovingDetails = () => (
    <ScrollView
      style={styles.stepScrollView}
      contentContainerStyle={[
        styles.scrollContent,
        { paddingBottom: insets.bottom + 100 },
      ]}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
    >
      {/* City: only cities Atarashi serves (config-driven, from the API) */}
      <View style={styles.locationCard}>
        <View style={styles.cardHeaderRow}>
          <View style={[styles.dotBadge, { backgroundColor: colors.primary }]}>
            <Building2 size={14} color={colors.dark} />
          </View>
          <Text style={styles.cardSectionTitle}>YOUR CITY</Text>
        </View>
        {optionsLoading && !options && (
          <View style={styles.inlineStatusRow}>
            <ActivityIndicator size="small" color={colors.dark} />
            <Text style={styles.inlineStatusText}>Loading cities…</Text>
          </View>
        )}
        {optionsError && !options && (
          <View style={styles.inlineErrorCard}>
            <CircleAlert size={16} color={colors.error} />
            <Text style={styles.inlineErrorText}>{optionsError}</Text>
            <TouchableOpacity
              style={styles.retryPill}
              onPress={() => setOptionsAttempt((n) => n + 1)}
              accessibilityRole="button"
            >
              <RotateCcw size={13} color={colors.dark} />
              <Text style={styles.retryPillText}>Retry</Text>
            </TouchableOpacity>
          </View>
        )}
        {options && options.cities.length === 0 && (
          <Text style={styles.inlineStatusText}>
            House shifting is not open in any city yet. Please check again soon.
          </Text>
        )}
        {options && options.cities.length > 0 && (
          <View style={styles.horizontalChipsRow}>
            {options.cities.map((c) => {
              const isSelected = cityId === c.id;
              return (
                <TouchableOpacity
                  key={`city-${c.id}`}
                  style={[styles.chipPill, isSelected && styles.chipPillActive]}
                  onPress={() => {
                    if (c.id !== cityId) {
                      setCityId(c.id);
                      setEstimate(null);
                    }
                  }}
                  activeOpacity={0.8}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: isSelected }}
                >
                  <Text style={[styles.chipPillText, isSelected && styles.chipPillTextActive]}>
                    {c.name}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        )}
      </View>

      {/* Intro Hero Banner */}
      <View style={styles.heroBanner}>
        <View style={styles.heroBannerIconWrap}>
          <Truck size={24} color={colors.primaryDark} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.heroBannerTitle}>Dedicated Shifting Vehicle</Text>
          <Text style={styles.heroBannerSubtitle}>
            Trained 2-3 man crew, sanitized container truck & doorstep loading
          </Text>
        </View>
      </View>

      {/* Pickup Location Card */}
      <View style={styles.locationCard}>
        <View style={styles.cardHeaderRow}>
          <View style={[styles.dotBadge, { backgroundColor: colors.primary }]}>
            <MapPin size={14} color={colors.dark} />
          </View>
          <Text style={styles.cardSectionTitle}>PICKUP LOCATION</Text>
        </View>

        <TextInput
          style={styles.addressInput}
          value={pickupAddr}
          onChangeText={setPickupAddr}
          placeholder="Enter complete pickup address with flat/house no."
          placeholderTextColor={colors.textMuted}
          multiline
        />

        <Text style={styles.subSectionTitle}>Floor Level</Text>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.horizontalChipsRow}
        >
          {FLOOR_OPTIONS.map((floor) => {
            const isSelected = pickupFloor === floor;
            return (
              <TouchableOpacity
                key={`p-floor-${floor}`}
                style={[
                  styles.chipPill,
                  isSelected && styles.chipPillActive,
                ]}
                onPress={() => setPickupFloor(floor)}
                activeOpacity={0.8}
              >
                <Text
                  style={[
                    styles.chipPillText,
                    isSelected && styles.chipPillTextActive,
                  ]}
                >
                  {floor}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        <Text style={styles.subSectionTitle}>Building Accessibility</Text>
        <View style={styles.accessibilityRow}>
          <TouchableOpacity
            style={[
              styles.accessChip,
              pickupAccessibility === 'lift' && styles.accessChipActive,
            ]}
            onPress={() => setPickupAccessibility('lift')}
            activeOpacity={0.8}
          >
            <Building2
              size={16}
              color={
                pickupAccessibility === 'lift'
                  ? colors.dark
                  : colors.textSecondary
              }
            />
            <Text
              style={[
                styles.accessChipText,
                pickupAccessibility === 'lift' && styles.accessChipTextActive,
              ]}
            >
              Lift available
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.accessChip,
              pickupAccessibility === 'no_lift' && styles.accessChipActive,
            ]}
            onPress={() => setPickupAccessibility('no_lift')}
            activeOpacity={0.8}
          >
            <Building
              size={16}
              color={
                pickupAccessibility === 'no_lift'
                  ? colors.dark
                  : colors.textSecondary
              }
            />
            <Text
              style={[
                styles.accessChipText,
                pickupAccessibility === 'no_lift' && styles.accessChipTextActive,
              ]}
            >
              No lift
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.accessChip,
              pickupAccessibility === 'ground_floor' && styles.accessChipActive,
            ]}
            onPress={() => {
              setPickupAccessibility('ground_floor');
              setPickupFloor('Ground Floor');
            }}
            activeOpacity={0.8}
          >
            <CheckCircle2
              size={16}
              color={
                pickupAccessibility === 'ground_floor'
                  ? colors.dark
                  : colors.textSecondary
              }
            />
            <Text
              style={[
                styles.accessChipText,
                pickupAccessibility === 'ground_floor' &&
                  styles.accessChipTextActive,
              ]}
            >
              Ground floor
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Drop Location Card */}
      <View style={styles.locationCard}>
        <View style={styles.cardHeaderRow}>
          <View style={[styles.dotBadge, { backgroundColor: colors.dark }]}>
            <MapPin size={14} color={colors.onDark} />
          </View>
          <Text style={styles.cardSectionTitle}>DROP LOCATION</Text>
        </View>

        <TextInput
          style={styles.addressInput}
          value={dropAddr}
          onChangeText={setDropAddr}
          placeholder="Enter complete drop address with apartment/society"
          placeholderTextColor={colors.textMuted}
          multiline
        />

        <Text style={styles.subSectionTitle}>Floor Level</Text>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.horizontalChipsRow}
        >
          {FLOOR_OPTIONS.map((floor) => {
            const isSelected = dropFloor === floor;
            return (
              <TouchableOpacity
                key={`d-floor-${floor}`}
                style={[
                  styles.chipPill,
                  isSelected && styles.chipPillActive,
                ]}
                onPress={() => setDropFloor(floor)}
                activeOpacity={0.8}
              >
                <Text
                  style={[
                    styles.chipPillText,
                    isSelected && styles.chipPillTextActive,
                  ]}
                >
                  {floor}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        <Text style={styles.subSectionTitle}>Building Accessibility</Text>
        <View style={styles.accessibilityRow}>
          <TouchableOpacity
            style={[
              styles.accessChip,
              dropAccessibility === 'lift' && styles.accessChipActive,
            ]}
            onPress={() => setDropAccessibility('lift')}
            activeOpacity={0.8}
          >
            <Building2
              size={16}
              color={
                dropAccessibility === 'lift'
                  ? colors.dark
                  : colors.textSecondary
              }
            />
            <Text
              style={[
                styles.accessChipText,
                dropAccessibility === 'lift' && styles.accessChipTextActive,
              ]}
            >
              Lift available
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.accessChip,
              dropAccessibility === 'no_lift' && styles.accessChipActive,
            ]}
            onPress={() => setDropAccessibility('no_lift')}
            activeOpacity={0.8}
          >
            <Building
              size={16}
              color={
                dropAccessibility === 'no_lift'
                  ? colors.dark
                  : colors.textSecondary
              }
            />
            <Text
              style={[
                styles.accessChipText,
                dropAccessibility === 'no_lift' && styles.accessChipTextActive,
              ]}
            >
              No lift
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.accessChip,
              dropAccessibility === 'ground_floor' && styles.accessChipActive,
            ]}
            onPress={() => {
              setDropAccessibility('ground_floor');
              setDropFloor('Ground Floor');
            }}
            activeOpacity={0.8}
          >
            <CheckCircle2
              size={16}
              color={
                dropAccessibility === 'ground_floor'
                  ? colors.dark
                  : colors.textSecondary
              }
            />
            <Text
              style={[
                styles.accessChipText,
                dropAccessibility === 'ground_floor' &&
                  styles.accessChipTextActive,
              ]}
            >
              Ground floor
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Trust & Guarantees */}
      <View style={styles.trustBanner}>
        <View style={styles.trustItem}>
          <ShieldCheck size={20} color={colors.primaryDark} />
          <Text style={styles.trustItemText}>Zero Damage Guarantee</Text>
        </View>
        <View style={styles.trustDivider} />
        <View style={styles.trustItem}>
          <Sparkles size={20} color={colors.primaryDark} />
          <Text style={styles.trustItemText}>Professional Movers</Text>
        </View>
      </View>
    </ScrollView>
  );

  // ==========================================
  // STEP 2: ADD ITEMS (INVENTORY CATALOG)
  // ==========================================
  const renderStep2AddItems = () => (
    <View style={styles.stepContainer}>
      {/* Search Input Bar */}
      <View style={styles.searchBarWrap}>
        <Search size={18} color={colors.textSecondary} />
        <TextInput
          style={styles.searchInput}
          placeholder="Search sofa, bed, fridge, boxes..."
          placeholderTextColor={colors.textMuted}
          value={searchQuery}
          onChangeText={setSearchQuery}
          clearButtonMode="while-editing"
        />
        {searchQuery.length > 0 && (
          <TouchableOpacity onPress={() => setSearchQuery('')}>
            <X size={16} color={colors.textSecondary} />
          </TouchableOpacity>
        )}
      </View>

      {/* Category Filter Pills (When not searching) */}
      {searchQuery.trim().length === 0 && (
        <View style={styles.categoriesRow}>
          {(['hall', 'bedroom', 'kitchen', 'others'] as InventoryCategory[]).map(
            (cat) => {
              const isSelected = activeCategory === cat;
              const count = categoryCounts[cat];
              const label =
                cat === 'hall'
                  ? 'Hall'
                  : cat === 'bedroom'
                  ? 'Bedroom'
                  : cat === 'kitchen'
                  ? 'Kitchen'
                  : 'Others';

              return (
                <TouchableOpacity
                  key={`cat-${cat}`}
                  style={[
                    styles.categoryPill,
                    isSelected && styles.categoryPillActive,
                  ]}
                  onPress={() => setActiveCategory(cat)}
                  activeOpacity={0.8}
                >
                  {renderCategoryIcon(
                    cat,
                    isSelected ? colors.dark : colors.textSecondary
                  )}
                  <Text
                    style={[
                      styles.categoryPillText,
                      isSelected && styles.categoryPillTextActive,
                    ]}
                  >
                    {label}
                  </Text>
                  {count > 0 && (
                    <View
                      style={[
                        styles.catBadge,
                        isSelected
                          ? styles.catBadgeActive
                          : styles.catBadgeInactive,
                      ]}
                    >
                      <Text
                        style={[
                          styles.catBadgeText,
                          isSelected && styles.catBadgeTextActive,
                        ]}
                      >
                        {count}
                      </Text>
                    </View>
                  )}
                </TouchableOpacity>
              );
            }
          )}
        </View>
      )}

      {/* Inventory Item List */}
      <ScrollView
        style={styles.stepScrollView}
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: insets.bottom + 110 },
        ]}
        showsVerticalScrollIndicator={false}
      >
        {visibleItems.length === 0 ? (
          <View style={styles.emptyStateWrap}>
            <Boxes size={40} color={colors.textMuted} />
            <Text style={styles.emptyStateTitle}>No items found</Text>
            <Text style={styles.emptyStateSubtitle}>
              Try searching for something else like "sofa", "bed", or "fridge"
            </Text>
          </View>
        ) : (
          visibleItems.map((item) => {
            const count = itemQuantities[item.id] || 0;
            return (
              <View key={`item-${item.id}`} style={styles.inventoryCard}>
                <View style={styles.inventoryCardLeft}>
                  <View style={styles.itemIconWrap}>
                    {renderCategoryIcon(item.category, colors.dark)}
                  </View>
                  <View style={{ flex: 1 }}>
                    <View style={styles.itemTitleRow}>
                      <Text style={styles.itemTitle}>{item.name}</Text>
                      {item.tag && (
                        <View style={styles.itemTagPill}>
                          <Text style={styles.itemTagText}>{item.tag}</Text>
                        </View>
                      )}
                    </View>
                    <Text style={styles.itemSubtitle}>{item.subtitle}</Text>
                    <Text style={styles.itemMetaHint}>
                      ~{item.weightKg} kg{item.isFragile ? ' • Fragile' : ''}
                      {item.needsDismantling ? ' • Dismantle included' : ''}
                    </Text>
                  </View>
                </View>

                {/* Counter Stepper or Add Button */}
                <View style={styles.counterWrap}>
                  {count === 0 ? (
                    <TouchableOpacity
                      style={styles.addButton}
                      onPress={() => handleUpdateItemQuantity(item.id, 1)}
                      activeOpacity={0.8}
                    >
                      <Plus size={14} color={colors.dark} />
                      <Text style={styles.addButtonText}>Add</Text>
                    </TouchableOpacity>
                  ) : (
                    <View style={styles.stepperContainer}>
                      <TouchableOpacity
                        style={styles.stepperBtn}
                        onPress={() => handleUpdateItemQuantity(item.id, -1)}
                        activeOpacity={0.7}
                      >
                        <Minus size={14} color={colors.dark} />
                      </TouchableOpacity>
                      <View style={styles.stepperCountWrap}>
                        <Text style={styles.stepperCountText}>{count}</Text>
                      </View>
                      <TouchableOpacity
                        style={styles.stepperBtn}
                        onPress={() => handleUpdateItemQuantity(item.id, 1)}
                        activeOpacity={0.7}
                      >
                        <Plus size={14} color={colors.dark} />
                      </TouchableOpacity>
                    </View>
                  )}
                </View>
              </View>
            );
          })
        )}
      </ScrollView>
    </View>
  );

  // ==========================================
  // STEP 3: SCHEDULE & REVIEW
  // ==========================================
  const renderStep3Schedule = () => (
    <ScrollView
      style={styles.stepScrollView}
      contentContainerStyle={[
        styles.scrollContent,
        { paddingBottom: insets.bottom + 120 },
      ]}
      showsVerticalScrollIndicator={false}
    >
      {/* Date Picker Header */}
      <View style={styles.sectionHeaderRow}>
        <Calendar size={18} color={colors.primaryDark} />
        <Text style={styles.step3SectionTitle}>Select Shifting Date</Text>
      </View>

      {optionsLoading && !options && (
        <View style={styles.inlineStatusRow}>
          <ActivityIndicator size="small" color={colors.dark} />
          <Text style={styles.inlineStatusText}>Loading available dates…</Text>
        </View>
      )}

      {optionsError && !options && (
        <View style={styles.inlineErrorCard}>
          <CircleAlert size={16} color={colors.error} />
          <Text style={styles.inlineErrorText}>{optionsError}</Text>
          <TouchableOpacity
            style={styles.retryPill}
            onPress={() => setOptionsAttempt((n) => n + 1)}
            accessibilityRole="button"
          >
            <RotateCcw size={13} color={colors.dark} />
            <Text style={styles.retryPillText}>Retry</Text>
          </TouchableOpacity>
        </View>
      )}

      {options && options.dates.length === 0 && (
        <View style={styles.inlineErrorCard}>
          <Info size={16} color={colors.textSecondary} />
          <Text style={styles.inlineErrorText}>
            No shifting dates are open right now. Please check again later.
          </Text>
        </View>
      )}

      {/* Horizontal Date Chips: base fare per date comes from the API */}
      {options && options.dates.length > 0 && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.horizontalDatesScroll}
        >
          {options.dates.map((item, idx) => {
            const isSelected = selectedDate === item.date;
            const labels = dateChipLabels(item.date, idx);
            return (
              <TouchableOpacity
                key={`date-chip-${item.date}`}
                style={[
                  styles.dateChipCard,
                  isSelected && styles.dateChipCardActive,
                ]}
                onPress={() => setSelectedDate(item.date)}
                activeOpacity={0.85}
                accessibilityRole="button"
                accessibilityState={{ selected: isSelected }}
              >
                <Text
                  style={[
                    styles.dateChipDayLabel,
                    isSelected && styles.dateChipDayLabelActive,
                  ]}
                >
                  {labels.dayLabel}
                </Text>
                <Text
                  style={[
                    styles.dateChipNumber,
                    isSelected && styles.dateChipNumberActive,
                  ]}
                >
                  {labels.dateNum} {labels.monthName}
                </Text>
                <View
                  style={[
                    styles.dateChipPricePill,
                    isSelected && styles.dateChipPricePillActive,
                  ]}
                >
                  <Text
                    style={[
                      styles.dateChipPriceText,
                      isSelected && styles.dateChipPriceTextActive,
                    ]}
                  >
                    from {rupees(item.base_fare_paise)}
                  </Text>
                </View>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      )}

      {/* Time of Day Tabs */}
      <View style={[styles.sectionHeaderRow, { marginTop: 22 }]}>
        <Clock size={18} color={colors.primaryDark} />
        <Text style={styles.step3SectionTitle}>Pickup Slot</Text>
      </View>

      <View style={styles.timeOfDayTabsWrap}>
        {(['morning', 'afternoon', 'evening'] as TimeOfDay[]).map((tod) => {
          const isSelected = selectedTimeOfDay === tod;
          const label =
            tod === 'morning'
              ? 'Morning (8AM-12PM)'
              : tod === 'afternoon'
              ? 'Afternoon (12PM-4PM)'
              : 'Evening (4PM-7PM)';

          return (
            <TouchableOpacity
              key={`tod-${tod}`}
              style={[
                styles.timeOfDayTab,
                isSelected && styles.timeOfDayTabActive,
              ]}
              onPress={() => {
                setSelectedTimeOfDay(tod);
                const first = TIME_SLOTS[tod].find((h) => openSlots.includes(h));
                if (first != null) setSelectedHour(first);
              }}
              activeOpacity={0.8}
            >
              <Text
                style={[
                  styles.timeOfDayTabText,
                  isSelected && styles.timeOfDayTabTextActive,
                ]}
              >
                {label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {/* Hourly Slots Radio Cards: slots too close to now are not bookable */}
      <View style={styles.slotsContainer}>
        {TIME_SLOTS[selectedTimeOfDay].map((hour) => {
          const isOpen = openSlots.includes(hour);
          const isSelected = isOpen && selectedHour === hour;
          return (
            <TouchableOpacity
              key={`slot-${hour}`}
              style={[
                styles.slotRadioCard,
                isSelected && styles.slotRadioCardActive,
                !isOpen && styles.slotRadioCardDisabled,
              ]}
              onPress={() => isOpen && setSelectedHour(hour)}
              disabled={!isOpen}
              activeOpacity={0.8}
              accessibilityRole="radio"
              accessibilityState={{ selected: isSelected, disabled: !isOpen }}
            >
              <View style={styles.slotRadioLeft}>
                <View
                  style={[
                    styles.radioCircle,
                    isSelected && styles.radioCircleActive,
                  ]}
                >
                  {isSelected && <View style={styles.radioDotInner} />}
                </View>
                <Text
                  style={[
                    styles.slotLabelText,
                    isSelected && styles.slotLabelTextActive,
                  ]}
                >
                  {slotLabel(hour)}
                </Text>
              </View>

              {!isOpen && (
                <View style={[styles.slotBadgePill, styles.slotBadgeMuted]}>
                  <Text style={[styles.slotBadgeText, styles.slotBadgeMutedText]}>
                    Not available
                  </Text>
                </View>
              )}
            </TouchableOpacity>
          );
        })}
      </View>

      {/* Packing Options */}
      <View style={[styles.sectionHeaderRow, { marginTop: 24 }]}>
        <Package size={18} color={colors.primaryDark} />
        <Text style={styles.step3SectionTitle}>Packing Options</Text>
      </View>

      {/* Option 1: Superior Multi-layer packing */}
      <TouchableOpacity
        style={[
          styles.packingCard,
          packingOption === 'superior' && styles.packingCardActive,
        ]}
        onPress={() => setPackingOption('superior')}
        activeOpacity={0.85}
      >
        <View style={styles.packingCardHeader}>
          <View style={styles.slotRadioLeft}>
            <View
              style={[
                styles.radioCircle,
                packingOption === 'superior' && styles.radioCircleActive,
              ]}
            >
              {packingOption === 'superior' && (
                <View style={styles.radioDotInner} />
              )}
            </View>
            <View>
              <View style={styles.packingTitleRow}>
                <Text style={styles.packingTitle}>
                  SUPERIOR Multi-layer packing
                </Text>
                <View style={styles.recommendedBadge}>
                  <Text style={styles.recommendedBadgeText}>RECOMMENDED</Text>
                </View>
              </View>
              <Text style={styles.packingPriceTag}>
                {options ? rupees(options.addons.packing_superior_paise) : '…'} (bubble wrap & 3-ply sheets)
              </Text>
            </View>
          </View>
        </View>
        <Text style={styles.packingDescription}>
          Heavy duty bubble wrap for electronics, 3-ply corrugated sheets for
          furniture, edge foam protectors & stretch film.
        </Text>
      </TouchableOpacity>

      {/* Option 2: No packing */}
      <TouchableOpacity
        style={[
          styles.packingCard,
          packingOption === 'none' && styles.packingCardActive,
          { marginTop: 10 },
        ]}
        onPress={() => setPackingOption('none')}
        activeOpacity={0.85}
      >
        <View style={styles.packingCardHeader}>
          <View style={styles.slotRadioLeft}>
            <View
              style={[
                styles.radioCircle,
                packingOption === 'none' && styles.radioCircleActive,
              ]}
            >
              {packingOption === 'none' && (
                <View style={styles.radioDotInner} />
              )}
            </View>
            <View>
              <Text style={styles.packingTitle}>No packing</Text>
              <Text style={styles.packingPriceTag}>₹0</Text>
            </View>
          </View>
        </View>
        <Text style={styles.packingDescription}>
          Transported directly as-is without packing material. Blankets and
          straps used inside the truck.
        </Text>
      </TouchableOpacity>

      {/* Optional Add-ons */}
      <View style={[styles.sectionHeaderRow, { marginTop: 24 }]}>
        <Sparkles size={18} color={colors.primaryDark} />
        <Text style={styles.step3SectionTitle}>Optional Add-ons</Text>
      </View>

      <TouchableOpacity
        style={[styles.addonCard, unpackingAddon && styles.addonCardActive]}
        onPress={() => setUnpackingAddon(!unpackingAddon)}
        activeOpacity={0.85}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: unpackingAddon }}
      >
        <View style={styles.addonCardContent}>
          <View
            style={[
              styles.checkboxBox,
              unpackingAddon && styles.checkboxBoxActive,
            ]}
          >
            {unpackingAddon && <Check size={14} color={colors.dark} />}
          </View>
          <View style={{ flex: 1 }}>
            <View style={styles.addonTitleRow}>
              <Text style={styles.addonTitle}>Unpacking all items</Text>
              <Text style={styles.addonPrice}>
                {options ? `+${rupees(options.addons.unpacking_paise)}` : ''}
              </Text>
            </View>
            <Text style={styles.addonSubtitle}>
              Crew unboxes cartons and places items in respective destination
              rooms.
            </Text>
          </View>
        </View>
      </TouchableOpacity>

      <TouchableOpacity
        style={[
          styles.addonCard,
          dismantlingAddon && styles.addonCardActive,
          { marginTop: 10 },
        ]}
        onPress={() => setDismantlingAddon(!dismantlingAddon)}
        activeOpacity={0.85}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: dismantlingAddon }}
      >
        <View style={styles.addonCardContent}>
          <View
            style={[
              styles.checkboxBox,
              dismantlingAddon && styles.checkboxBoxActive,
            ]}
          >
            {dismantlingAddon && <Check size={14} color={colors.dark} />}
          </View>
          <View style={{ flex: 1 }}>
            <View style={styles.addonTitleRow}>
              <Text style={styles.addonTitle}>Carpentry & Reassembly</Text>
              <Text style={styles.addonPrice}>
                {options ? `+${rupees(options.addons.carpentry_paise)}` : ''}
              </Text>
            </View>
            <Text style={styles.addonSubtitle}>
              Carpenter dismantles beds/wardrobes at pickup & reassembles at
              drop.
            </Text>
          </View>
        </View>
      </TouchableOpacity>

      {/* Payment: wallet booking amount, or cash after the move where the city allows it */}
      <View style={[styles.sectionHeaderRow, { marginTop: 24 }]}>
        <CheckCircle2 size={18} color={colors.primaryDark} />
        <Text style={styles.step3SectionTitle}>Payment</Text>
      </View>

      {(['wallet', 'cash'] as MovePaymentMethod[]).map((method, idx) => {
        const cashOff = method === 'cash' && !options?.city?.cash_on_delivery_enabled;
        const isSelected = paymentMethod === method && !cashOff;
        return (
          <TouchableOpacity
            key={`pay-${method}`}
            style={[
              styles.packingCard,
              isSelected && styles.packingCardActive,
              cashOff && styles.slotRadioCardDisabled,
              idx > 0 && { marginTop: 10 },
            ]}
            onPress={() => !cashOff && setPaymentMethod(method)}
            disabled={cashOff}
            activeOpacity={0.85}
            accessibilityRole="radio"
            accessibilityState={{ selected: isSelected, disabled: cashOff }}
          >
            <View style={styles.packingCardHeader}>
              <View style={styles.slotRadioLeft}>
                <View style={[styles.radioCircle, isSelected && styles.radioCircleActive]}>
                  {isSelected && <View style={styles.radioDotInner} />}
                </View>
                <Text style={styles.packingTitle}>
                  {method === 'wallet' ? 'Booking amount from wallet' : 'Cash after the move'}
                </Text>
              </View>
            </View>
            <Text style={styles.packingDescription}>
              {method === 'wallet'
                ? 'Pay a small booking amount from your Atarashi wallet when you accept the quote. It locks your slot and counts towards the bill.'
                : cashOff
                ? `Not available in ${options?.city?.name ?? 'this city'} right now.`
                : 'No booking amount. Pay the whole bill in cash once your goods are delivered.'}
            </Text>
          </TouchableOpacity>
        );
      })}

      {/* Fare Summary: every line comes from the API estimate */}
      <View style={styles.fareBreakdownCard}>
        <Text style={styles.breakdownHeaderTitle}>Price Estimate</Text>

        {estimateLoading && (
          <View style={styles.inlineStatusRow}>
            <ActivityIndicator size="small" color={colors.dark} />
            <Text style={styles.inlineStatusText}>Calculating your estimate…</Text>
          </View>
        )}

        {!estimateLoading && estimateError && (
          <View style={styles.inlineErrorCard}>
            <CircleAlert size={16} color={colors.error} />
            <Text style={styles.inlineErrorText}>{estimateError}</Text>
            <TouchableOpacity
              style={styles.retryPill}
              onPress={() => setEstimateAttempt((n) => n + 1)}
              accessibilityRole="button"
            >
              <RotateCcw size={13} color={colors.dark} />
              <Text style={styles.retryPillText}>Retry</Text>
            </TouchableOpacity>
          </View>
        )}

        {estimateIsCurrent && estimate && (
          <>
            {estimate.lines.map((line) => (
              <View key={line.code} style={styles.breakdownRow}>
                <Text style={styles.breakdownLabel}>{line.label}</Text>
                <Text style={styles.breakdownValue}>
                  {line.code === 'base' ? '' : '+'}
                  {rupees(line.amount_paise)}
                </Text>
              </View>
            ))}

            <View style={styles.breakdownDivider} />

            <View style={styles.breakdownTotalRow}>
              <View>
                <Text style={styles.breakdownTotalLabel}>Estimated Total</Text>
                <Text style={styles.breakdownSubtext}>
                  Final price confirmed by our team
                </Text>
              </View>
              <Text style={styles.breakdownTotalValue}>
                {rupees(estimate.total_paise)}
              </Text>
            </View>

            <View style={styles.paymentTermsCallout}>
              <CheckCircle2 size={16} color={colors.primaryDark} />
              <Text style={styles.paymentTermsText}>
                {paymentMethod === 'cash'
                  ? 'Nothing to pay now. Our team reviews your request and sends the final quote. Accept it to confirm, then pay the whole amount in cash after the move.'
                  : `Nothing to pay now. Our team reviews your request and sends the final quote. When you accept it, a booking amount (about ${rupees(
                      estimate.booking_amount_paise
                    )} for this estimate) is paid from your Atarashi wallet. The rest is paid after the move.`}
              </Text>
            </View>
          </>
        )}
      </View>
    </ScrollView>
  );

  // ==========================================
  // HELP & FAQS MODAL
  // ==========================================
  const renderHelpFaqsModal = () => (
    <Modal
      visible={faqModalVisible}
      animationType="fade"
      transparent
      onRequestClose={() => setFaqModalVisible(false)}
    >
      <View style={styles.faqModalOverlay}>
        <View style={styles.faqModalCard}>
          {/* Header */}
          <View style={styles.faqModalHeader}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <CircleHelp size={20} color={colors.primaryDark} />
              <Text style={styles.faqModalTitle}>House Shifting Help & FAQs</Text>
            </View>
            <TouchableOpacity
              onPress={() => setFaqModalVisible(false)}
              style={styles.faqCloseBtn}
            >
              <X size={20} color={colors.dark} />
            </TouchableOpacity>
          </View>

          {/* FAQ List */}
          <ScrollView
            style={styles.faqScrollView}
            showsVerticalScrollIndicator={false}
          >
            {faqs.map((faq, idx) => {
              const isExpanded = expandedFaq === idx;
              return (
                <View key={`faq-${idx}`} style={styles.faqItemCard}>
                  <TouchableOpacity
                    style={styles.faqQuestionRow}
                    onPress={() => setExpandedFaq(isExpanded ? null : idx)}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.faqQuestionText}>{faq.question}</Text>
                    <ChevronDown
                      size={18}
                      color={colors.textSecondary}
                      style={{
                        transform: [{ rotate: isExpanded ? '180deg' : '0deg' }],
                      }}
                    />
                  </TouchableOpacity>
                  {isExpanded && (
                    <Text style={styles.faqAnswerText}>{faq.answer}</Text>
                  )}
                </View>
              );
            })}

            <View style={styles.faqSupportCallout}>
              <Text style={styles.faqSupportTitle}>Need shifting assistance?</Text>
              <Text style={styles.faqSupportDesc}>
                Our moving coordinators are available 7 AM to 10 PM daily.
              </Text>
            </View>
          </ScrollView>

          {/* Dismiss button */}
          <TouchableOpacity
            style={styles.faqGotItBtn}
            onPress={() => setFaqModalVisible(false)}
            activeOpacity={0.85}
          >
            <Text style={styles.faqGotItBtnText}>Got it</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );

  return (
    <Modal
      visible={visible}
      animationType="slide"
      onRequestClose={handleBack}
      presentationStyle="fullScreen"
    >
      <View style={[styles.container, { paddingTop: insets.top }]}>
        {/* Top Header */}
        <View style={styles.topHeader}>
          <TouchableOpacity
            style={styles.headerBackBtn}
            onPress={handleBack}
            activeOpacity={0.8}
          >
            <ArrowLeft size={22} color={colors.dark} />
          </TouchableOpacity>

          <View style={styles.headerTitleWrap}>
            <Text style={styles.headerTitle}>House Shifting</Text>
            <Text style={styles.headerSubtitle}>
              {currentStep === 1
                ? 'Step 1 of 3 • Moving Details'
                : currentStep === 2
                ? 'Step 2 of 3 • Select Inventory'
                : 'Step 3 of 3 • Schedule & Review'}
            </Text>
          </View>

          <TouchableOpacity
            style={styles.faqTriggerBtn}
            onPress={() => setFaqModalVisible(true)}
            activeOpacity={0.8}
          >
            <CircleHelp size={16} color={colors.dark} />
            <Text style={styles.faqTriggerText}>Help & FAQs</Text>
          </TouchableOpacity>
        </View>

        {/* Stepper Progress Bar */}
        <View style={styles.stepperContainerBar}>
          {/* Step 1 */}
          <TouchableOpacity
            style={styles.stepItem}
            onPress={() => goToStep(1)}
            activeOpacity={0.8}
          >
            <View
              style={[
                styles.stepCircle,
                currentStep >= 1 && styles.stepCircleActive,
                currentStep > 1 && styles.stepCircleCompleted,
              ]}
            >
              {currentStep > 1 ? (
                <Check size={12} color={colors.dark} />
              ) : (
                <Text
                  style={[
                    styles.stepCircleNumber,
                    currentStep >= 1 && styles.stepCircleNumberActive,
                  ]}
                >
                  1
                </Text>
              )}
            </View>
            <Text
              style={[
                styles.stepLabel,
                currentStep >= 1 && styles.stepLabelActive,
              ]}
              numberOfLines={1}
            >
              Moving details
            </Text>
          </TouchableOpacity>

          <View
            style={[
              styles.stepConnectorLine,
              currentStep >= 2 && styles.stepConnectorLineActive,
            ]}
          />

          {/* Step 2 */}
          <TouchableOpacity
            style={styles.stepItem}
            onPress={() => goToStep(2)}
            activeOpacity={0.8}
          >
            <View
              style={[
                styles.stepCircle,
                currentStep >= 2 && styles.stepCircleActive,
                currentStep > 2 && styles.stepCircleCompleted,
              ]}
            >
              {currentStep > 2 ? (
                <Check size={12} color={colors.dark} />
              ) : (
                <Text
                  style={[
                    styles.stepCircleNumber,
                    currentStep >= 2 && styles.stepCircleNumberActive,
                  ]}
                >
                  2
                </Text>
              )}
            </View>
            <Text
              style={[
                styles.stepLabel,
                currentStep >= 2 && styles.stepLabelActive,
              ]}
              numberOfLines={1}
            >
              Add items
            </Text>
          </TouchableOpacity>

          <View
            style={[
              styles.stepConnectorLine,
              currentStep >= 3 && styles.stepConnectorLineActive,
            ]}
          />

          {/* Step 3 */}
          <TouchableOpacity
            style={styles.stepItem}
            onPress={() => goToStep(3)}
            activeOpacity={0.8}
          >
            <View
              style={[
                styles.stepCircle,
                currentStep >= 3 && styles.stepCircleActive,
              ]}
            >
              <Text
                style={[
                  styles.stepCircleNumber,
                  currentStep >= 3 && styles.stepCircleNumberActive,
                ]}
              >
                3
              </Text>
            </View>
            <Text
              style={[
                styles.stepLabel,
                currentStep >= 3 && styles.stepLabelActive,
              ]}
              numberOfLines={1}
            >
              Schedule
            </Text>
          </TouchableOpacity>
        </View>

        {/* Content of Active Step */}
        <View style={styles.bodyWrap}>
          {currentStep === 1 && renderStep1MovingDetails()}
          {currentStep === 2 && renderStep2AddItems()}
          {currentStep === 3 && renderStep3Schedule()}
        </View>

        {/* Bottom CTA Bar */}
        <View
          style={[
            styles.bottomStickyBar,
            { paddingBottom: insets.bottom > 0 ? insets.bottom + 8 : 16 },
          ]}
        >
          {currentStep === 1 && step1Error && (
            <Text style={styles.ctaErrorText}>{step1Error}</Text>
          )}
          {currentStep === 1 && (
            <TouchableOpacity
              style={styles.primaryPillBtn}
              onPress={() => goToStep(2)}
              activeOpacity={0.88}
            >
              <Text style={styles.primaryPillBtnText}>
                Check Price & Add Items →
              </Text>
            </TouchableOpacity>
          )}

          {currentStep === 2 && (
            <View style={styles.step2BottomRow}>
              <View style={styles.step2SummaryLeft}>
                <Text style={styles.step2ItemsCount}>
                  {totalItemsCount} {totalItemsCount === 1 ? 'Item' : 'Items'}{' '}
                  Added
                </Text>
                <Text style={styles.step2HomeEstimate}>{homeSizeEstimate}</Text>
              </View>

              <TouchableOpacity
                style={[
                  styles.step2ProceedBtn,
                  totalItemsCount === 0 && styles.step2ProceedBtnDisabled,
                ]}
                onPress={() => goToStep(3)}
                disabled={totalItemsCount === 0}
                activeOpacity={0.88}
              >
                <Text
                  style={[
                    styles.step2ProceedBtnText,
                    totalItemsCount === 0 && styles.step2ProceedBtnTextDisabled,
                  ]}
                >
                  Proceed to Schedule →
                </Text>
              </TouchableOpacity>
            </View>
          )}

          {currentStep === 3 && (
            <View style={{ width: '100%', gap: 8 }}>
              {submitError && <Text style={styles.ctaErrorText}>{submitError}</Text>}
              <TouchableOpacity
                style={[
                  styles.confirmPillFallbackBtn,
                  !canSubmit && styles.step2ProceedBtnDisabled,
                ]}
                onPress={handleConfirmBooking}
                activeOpacity={0.88}
                disabled={!canSubmit}
                accessibilityRole="button"
                accessibilityState={{ disabled: !canSubmit, busy: isSubmitting }}
              >
                {isSubmitting ? (
                  <ActivityIndicator size="small" color={colors.dark} />
                ) : (
                  <Text style={styles.confirmPillFallbackText}>
                    {estimateIsCurrent && estimate
                      ? `Request Shifting • Est. ${rupees(estimate.total_paise)} →`
                      : selectedHour == null && options
                      ? 'Pick a date and slot'
                      : 'Waiting for estimate…'}
                  </Text>
                )}
              </TouchableOpacity>
              <Text style={styles.ctaHintText}>
                No payment now. You will get the final quote in the Activity tab.
              </Text>
            </View>
          )}
        </View>

        {/* Help & FAQs Sheet */}
        {renderHelpFaqsModal()}
      </View>
    </Modal>
  );
}

// ==========================================
// NEOMORPHIC STYLES
// ==========================================

const styles = StyleSheet.create({
  ctaErrorText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.error,
    textAlign: 'center',
    marginBottom: 6,
  },
  ctaHintText: {
    fontSize: 11,
    color: colors.textSecondary,
    textAlign: 'center',
  },
  inlineStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 12,
  },
  inlineStatusText: {
    fontSize: 13,
    color: colors.textSecondary,
  },
  inlineErrorCard: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    paddingVertical: 10,
  },
  inlineErrorText: {
    flex: 1,
    minWidth: 160,
    fontSize: 13,
    color: colors.textPrimary,
  },
  retryPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  retryPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.dark,
  },
  slotRadioCardDisabled: {
    opacity: 0.45,
  },
  container: {
    flex: 1,
    backgroundColor: colors.background, // Chalk #F4F7F4
  },
  bodyWrap: {
    flex: 1,
  },
  stepContainer: {
    flex: 1,
  },
  stepScrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingTop: 12,
  },

  // ---------------- HEADER ----------------
  topHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: colors.background,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  headerBackBtn: {
    width: 40,
    height: 40,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.border,
    ...shadows.button,
  },
  headerTitleWrap: {
    flex: 1,
    marginHorizontal: 12,
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: colors.textPrimary,
    letterSpacing: -0.3,
  },
  headerSubtitle: {
    fontSize: 12,
    fontWeight: '500',
    color: colors.textSecondary,
    marginTop: 1,
  },
  faqTriggerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.surface,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    ...shadows.button,
  },
  faqTriggerText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.textPrimary,
  },

  // ---------------- STEPPER ----------------
  stepperContainerBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 12,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  stepItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  stepCircle: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1.5,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepCircleActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primaryDark,
  },
  stepCircleCompleted: {
    backgroundColor: colors.primary,
    borderColor: colors.primaryDark,
  },
  stepCircleNumber: {
    fontSize: 12,
    fontWeight: '800',
    color: colors.textSecondary,
  },
  stepCircleNumberActive: {
    color: colors.dark,
  },
  stepLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  stepLabelActive: {
    color: colors.textPrimary,
    fontWeight: '800',
  },
  stepConnectorLine: {
    flex: 1,
    height: 2,
    backgroundColor: colors.border,
    marginHorizontal: 8,
  },
  stepConnectorLineActive: {
    backgroundColor: colors.primary,
  },

  // ---------------- STEP 1: MOVING DETAILS ----------------
  heroBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: colors.surface,
    borderRadius: 16,
    padding: 14,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: colors.border,
    ...shadows.card,
  },
  heroBannerIconWrap: {
    width: 44,
    height: 44,
    borderRadius: radius.pill,
    backgroundColor: colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroBannerTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: colors.textPrimary,
  },
  heroBannerSubtitle: {
    fontSize: 12,
    color: colors.textSecondary,
    marginTop: 2,
    lineHeight: 16,
  },

  locationCard: {
    backgroundColor: colors.surface,
    borderRadius: 18,
    padding: 16,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: colors.border,
    ...shadows.card,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 10,
  },
  dotBadge: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardSectionTitle: {
    fontSize: 12,
    fontWeight: '800',
    color: colors.textSecondary,
    letterSpacing: 0.8,
  },
  addressInput: {
    fontSize: 14,
    color: colors.textPrimary,
    backgroundColor: colors.surfaceSubtle,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    minHeight: 52,
    borderWidth: 1,
    borderColor: colors.border,
    textAlignVertical: 'top',
  },
  subSectionTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.textSecondary,
    marginTop: 14,
    marginBottom: 8,
  },
  horizontalChipsRow: {
    flexDirection: 'row',
    gap: 8,
    paddingVertical: 2,
  },
  chipPill: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
  },
  chipPillActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primaryDark,
  },
  chipPillText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  chipPillTextActive: {
    color: colors.dark,
    fontWeight: '800',
  },

  accessibilityRow: {
    flexDirection: 'row',
    gap: 8,
  },
  accessChip: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    paddingHorizontal: 6,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
  },
  accessChipActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primaryDark,
  },
  accessChipText: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  accessChipTextActive: {
    color: colors.dark,
    fontWeight: '800',
  },

  trustBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    backgroundColor: colors.surface,
    borderRadius: 16,
    paddingVertical: 12,
    paddingHorizontal: 8,
    marginTop: 4,
    borderWidth: 1,
    borderColor: colors.border,
    ...shadows.card,
  },
  trustItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  trustItemText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  trustDivider: {
    width: 1,
    height: 18,
    backgroundColor: colors.border,
  },

  // ---------------- STEP 2: INVENTORY CATALOG ----------------
  searchBarWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    marginHorizontal: 16,
    marginTop: 12,
    marginBottom: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 8,
    ...shadows.card,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    color: colors.textPrimary,
    padding: 0,
  },
  categoriesRow: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    paddingVertical: 8,
    gap: 8,
  },
  categoryPill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 8,
    paddingHorizontal: 8,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    ...shadows.card,
  },
  categoryPillActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primaryDark,
  },
  categoryPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.textSecondary,
  },
  categoryPillTextActive: {
    color: colors.dark,
    fontWeight: '800',
  },
  catBadge: {
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: radius.pill,
  },
  catBadgeActive: {
    backgroundColor: colors.dark,
  },
  catBadgeInactive: {
    backgroundColor: colors.surfaceSubtle,
  },
  catBadgeText: {
    fontSize: 10,
    fontWeight: '800',
    color: colors.textSecondary,
  },
  catBadgeTextActive: {
    color: colors.primary,
  },

  inventoryCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.surface,
    borderRadius: 16,
    padding: 14,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: colors.border,
    ...shadows.card,
  },
  inventoryCardLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingRight: 8,
  },
  itemIconWrap: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: colors.surfaceSubtle,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.border,
  },
  itemTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  itemTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: colors.textPrimary,
  },
  itemTagPill: {
    backgroundColor: colors.primaryLight,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radius.pill,
  },
  itemTagText: {
    fontSize: 10,
    fontWeight: '700',
    color: colors.primaryDark,
  },
  itemSubtitle: {
    fontSize: 12,
    color: colors.textSecondary,
    marginTop: 2,
  },
  itemMetaHint: {
    fontSize: 11,
    color: colors.textMuted,
    marginTop: 2,
    fontWeight: '500',
  },
  counterWrap: {
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  addButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.primary,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: radius.pill,
    ...shadows.button,
  },
  addButtonText: {
    fontSize: 12,
    fontWeight: '800',
    color: colors.dark,
  },
  stepperContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surfaceSubtle,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 2,
  },
  stepperBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    ...shadows.button,
  },
  stepperCountWrap: {
    paddingHorizontal: 10,
  },
  stepperCountText: {
    fontSize: 13,
    fontWeight: '800',
    color: colors.textPrimary,
  },

  emptyStateWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 48,
    gap: 8,
  },
  emptyStateTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.textPrimary,
  },
  emptyStateSubtitle: {
    fontSize: 13,
    color: colors.textSecondary,
    textAlign: 'center',
    paddingHorizontal: 32,
  },

  // ---------------- STEP 3: SCHEDULE ----------------
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 10,
  },
  step3SectionTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: colors.textPrimary,
  },
  horizontalDatesScroll: {
    flexDirection: 'row',
    gap: 10,
    paddingVertical: 2,
  },
  dateChipCard: {
    width: 100,
    backgroundColor: colors.surface,
    borderRadius: 16,
    padding: 10,
    alignItems: 'center',
    borderWidth: 1.5,
    borderColor: colors.border,
    ...shadows.card,
  },
  dateChipCardActive: {
    backgroundColor: colors.primaryLight,
    borderColor: colors.primaryDark,
  },
  dateChipDayLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.textSecondary,
  },
  dateChipDayLabelActive: {
    color: colors.primaryDark,
    fontWeight: '800',
  },
  dateChipNumber: {
    fontSize: 13,
    fontWeight: '800',
    color: colors.textPrimary,
    marginVertical: 4,
  },
  dateChipNumberActive: {
    color: colors.dark,
  },
  dateChipPricePill: {
    backgroundColor: colors.surfaceSubtle,
    borderRadius: radius.pill,
    paddingHorizontal: 6,
    paddingVertical: 2,
    marginTop: 2,
  },
  dateChipPricePillActive: {
    backgroundColor: colors.primary,
  },
  dateChipPriceText: {
    fontSize: 10,
    fontWeight: '800',
    color: colors.textSecondary,
  },
  dateChipPriceTextActive: {
    color: colors.dark,
  },

  timeOfDayTabsWrap: {
    flexDirection: 'row',
    gap: 6,
    marginBottom: 12,
  },
  timeOfDayTab: {
    flex: 1,
    paddingVertical: 8,
    paddingHorizontal: 4,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    ...shadows.card,
  },
  timeOfDayTabActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primaryDark,
  },
  timeOfDayTabText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.textSecondary,
  },
  timeOfDayTabTextActive: {
    color: colors.dark,
    fontWeight: '800',
  },

  slotsContainer: {
    gap: 8,
  },
  slotRadioCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.surface,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderWidth: 1,
    borderColor: colors.border,
    ...shadows.card,
  },
  slotRadioCardActive: {
    borderColor: colors.primaryDark,
    backgroundColor: colors.primaryLight,
  },
  slotRadioLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  radioCircle: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
  },
  radioCircleActive: {
    borderColor: colors.primaryDark,
  },
  radioDotInner: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: colors.primaryDark,
  },
  slotLabelText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  slotLabelTextActive: {
    color: colors.dark,
    fontWeight: '800',
  },
  slotBadgePill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.pill,
  },
  slotBadgeText: {
    fontSize: 10,
    fontWeight: '800',
  },
  slotBadgeAlert: {
    backgroundColor: '#FEE2E2',
  },
  slotBadgeAlertText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#DC2626',
  },
  slotBadgeActive: {
    backgroundColor: colors.primary,
  },
  slotBadgeActiveText: {
    fontSize: 10,
    fontWeight: '800',
    color: colors.dark,
  },
  slotBadgeMuted: {
    backgroundColor: colors.surfaceSubtle,
  },
  slotBadgeMutedText: {
    fontSize: 10,
    fontWeight: '600',
    color: colors.textSecondary,
  },

  // ---------------- PACKING & ADDONS ----------------
  packingCard: {
    backgroundColor: colors.surface,
    borderRadius: 16,
    padding: 14,
    borderWidth: 1.5,
    borderColor: colors.border,
    ...shadows.card,
  },
  packingCardActive: {
    borderColor: colors.primaryDark,
    backgroundColor: colors.primaryLight,
  },
  packingCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  packingTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  packingTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: colors.textPrimary,
  },
  recommendedBadge: {
    backgroundColor: colors.primary,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radius.pill,
  },
  recommendedBadgeText: {
    fontSize: 9,
    fontWeight: '900',
    color: colors.dark,
  },
  packingPriceTag: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.primaryDark,
    marginTop: 2,
  },
  packingDescription: {
    fontSize: 12,
    color: colors.textSecondary,
    lineHeight: 17,
    marginTop: 4,
    paddingLeft: 30,
  },

  addonCard: {
    backgroundColor: colors.surface,
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: colors.border,
    ...shadows.card,
  },
  addonCardActive: {
    borderColor: colors.primaryDark,
    backgroundColor: colors.surface,
  },
  addonCardContent: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
  },
  checkboxBox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  checkboxBoxActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primaryDark,
  },
  addonTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  addonTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: colors.textPrimary,
  },
  addonPrice: {
    fontSize: 13,
    fontWeight: '800',
    color: colors.primaryDark,
  },
  addonSubtitle: {
    fontSize: 12,
    color: colors.textSecondary,
    marginTop: 3,
    lineHeight: 16,
  },

  // ---------------- FARE SUMMARY BREAKDOWN ----------------
  fareBreakdownCard: {
    backgroundColor: colors.surface,
    borderRadius: 18,
    padding: 16,
    marginTop: 22,
    borderWidth: 1,
    borderColor: colors.border,
    ...shadows.card,
  },
  breakdownHeaderTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.textPrimary,
    marginBottom: 12,
  },
  breakdownRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 4,
  },
  breakdownLabel: {
    fontSize: 13,
    color: colors.textSecondary,
  },
  breakdownValue: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  breakdownDivider: {
    height: 1,
    backgroundColor: colors.border,
    marginVertical: 10,
  },
  breakdownTotalRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  breakdownTotalLabel: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.textPrimary,
  },
  breakdownSubtext: {
    fontSize: 11,
    color: colors.textMuted,
    marginTop: 1,
  },
  breakdownTotalValue: {
    fontSize: 22,
    fontWeight: '900',
    color: colors.textPrimary,
  },
  paymentTermsCallout: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.primaryLight,
    padding: 10,
    borderRadius: 12,
    marginTop: 12,
  },
  paymentTermsText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.primaryDark,
    flex: 1,
    lineHeight: 15,
  },

  // ---------------- BOTTOM STICKY BAR ----------------
  bottomStickyBar: {
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingHorizontal: 16,
    paddingTop: 12,
    ...shadows.floating,
  },
  primaryPillBtn: {
    backgroundColor: colors.primary,
    borderRadius: radius.pill,
    height: 52,
    alignItems: 'center',
    justifyContent: 'center',
    ...shadows.button,
  },
  primaryPillBtnText: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.dark,
    letterSpacing: 0.2,
  },
  step2BottomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  step2SummaryLeft: {
    flex: 1,
  },
  step2ItemsCount: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.textPrimary,
  },
  step2HomeEstimate: {
    fontSize: 12,
    color: colors.textSecondary,
    marginTop: 1,
  },
  step2ProceedBtn: {
    backgroundColor: colors.dark,
    paddingHorizontal: 20,
    height: 48,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    ...shadows.button,
  },
  step2ProceedBtnDisabled: {
    backgroundColor: colors.surfacePressed,
  },
  step2ProceedBtnText: {
    fontSize: 14,
    fontWeight: '800',
    color: colors.onDark,
  },
  step2ProceedBtnTextDisabled: {
    color: colors.textMuted,
  },
  confirmPillFallbackBtn: {
    backgroundColor: colors.primary,
    height: 48,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    ...shadows.button,
  },
  confirmPillFallbackText: {
    fontSize: 14,
    fontWeight: '800',
    color: colors.dark,
  },

  // ---------------- FAQ MODAL ----------------
  faqModalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(17, 24, 19, 0.45)',
    justifyContent: 'flex-end',
  },
  faqModalCard: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    maxHeight: '80%',
    padding: 20,
    ...shadows.floating,
  },
  faqModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  faqModalTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.textPrimary,
  },
  faqCloseBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: colors.surfaceSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  faqScrollView: {
    marginBottom: 16,
  },
  faqItemCard: {
    backgroundColor: colors.surfaceSubtle,
    borderRadius: 14,
    padding: 12,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: colors.border,
  },
  faqQuestionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  faqQuestionText: {
    flex: 1,
    fontSize: 13,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  faqAnswerText: {
    fontSize: 12,
    color: colors.textSecondary,
    lineHeight: 17,
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  faqSupportCallout: {
    backgroundColor: colors.primaryLight,
    padding: 14,
    borderRadius: 14,
    marginTop: 6,
  },
  faqSupportTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: colors.primaryDark,
  },
  faqSupportDesc: {
    fontSize: 12,
    color: colors.textPrimary,
    marginTop: 2,
  },
  faqGotItBtn: {
    backgroundColor: colors.dark,
    height: 48,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    ...shadows.button,
  },
  faqGotItBtnText: {
    fontSize: 14,
    fontWeight: '800',
    color: colors.onDark,
  },
});
