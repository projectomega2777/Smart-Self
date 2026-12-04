'use client';

import React, { useState, useMemo, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  Receipt,
  Plus,
  Minus,
  Banknote,
  QrCode,
  Check,
  Trash2,
  AlertTriangle,
  Layers,
  Tag,
  Edit3,
  Printer,
} from 'lucide-react';
import { printPosReceipt } from '@/lib/desktop-bridge';
import { useLanguage } from '@/context/LanguageContext';
import { useInventory } from '@/context/InventoryContext';
import { useToast } from '@/context/ToastContext';
import { useAuth } from '@/context/AuthContext';
import { triggerHaptic } from '@/lib/utils';
import { formatQuantity } from '@/lib/quantity';
import { sumMoney } from '@/lib/currency';
import { SalesService } from '@/lib/sales-service';
import { StorageService } from '@/lib/storage';
import { createUuid } from '@/lib/uuid';
import {
  InventoryItem,
  ProductPriceTier,
  StorePricingPolicy,
  AppliedPriceType,
} from '@/lib/types';
import { BaseUnit } from '@/lib/units';
import { DEFAULT_STORE_POLICY } from '@/lib/pricing-engine';
import {
  VoiceBillingBar,
  type VoiceBillingFeedback,
} from '@/components/voice/VoiceBillingBar';
import {
  parseVoiceBillingCommand,
  parseVoiceBillingAction,
  splitVoiceBillingCommands,
  matchVoiceCommandToStock,
  type BillingStockMatch,
} from '@/lib/voice/billing-command';
import {
  getLearnedVoiceAliases,
  saveLearnedVoiceAlias,
} from '@/lib/voice/voice-aliases';

interface BillingModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialItems?: Array<{
    itemId: string;
    quantity: number;
    unit: string;
    /** Display name from the live counter, used when the row cannot be resolved. */
    name?: string;
  }>;
  customerLabel?: string;
  /** Receives the item/unit pairs that were actually recorded in the sale. */
  onBillCompleted?: (billedItems: Array<{ itemId: string; unit: string }>) => void;
}

interface BillingLineItem {
  id: string;
  itemId: string;
  name: string;
  quantity: number;
  unit: string;
  unitFactor: number;
  baseUnit: BaseUnit;
  quantityBase: number;
  stockUnit: string;
  stockUnitFactor: number;
  stockDelta: number;
  saleUnit: string;
  saleUnitFactor: number;
  unitPrice: number;
  originalPrice: number;
  discount: number;
  total: number;
  savings: number;
  appliedPriceType: AppliedPriceType;
  priceTierId: string | null;
  tierName?: string;
  overrideReason?: string | null;
  overrideBy?: string | null;
  marginPercent?: number | null;
}

function getCompatibleUnits(item: InventoryItem): string[] {
  const stockUnit = item.unit || 'pcs';
  const saleUnit = item.sale_unit || stockUnit;
  const baseUnit = item.base_unit;

  if (baseUnit === 'g' || stockUnit === 'kg' || stockUnit === 'g' || saleUnit === 'kg' || saleUnit === 'g') {
    return ['kg', 'g'];
  }
  if (baseUnit === 'ml' || stockUnit === 'L' || stockUnit === 'ml' || saleUnit === 'L' || saleUnit === 'ml') {
    return ['L', 'ml'];
  }
  if (item.pack_size_base && baseUnit && baseUnit !== stockUnit) {
    const list = [saleUnit, stockUnit, baseUnit];
    return Array.from(new Set(list));
  }
  const list = [saleUnit, stockUnit];
  return Array.from(new Set(list));
}

export function BillingModal({
  isOpen,
  onClose,
  initialItems,
  customerLabel,
  onBillCompleted,
}: BillingModalProps) {
  const { t, formatCurrency } = useLanguage();
  const { items, refreshItems } = useInventory();
  const { currentStore, user } = useAuth();
  const toast = useToast();

  const [selectedItemId, setSelectedItemId] = useState('');
  const [selectedUnit, setSelectedUnit] = useState<string>('pcs');
  const [quantity, setQuantity] = useState<number>(1);
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'upi'>('cash');
  const [lineItems, setLineItems] = useState<BillingLineItem[]>([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [voiceFeedback, setVoiceFeedback] = useState<VoiceBillingFeedback | null>(null);
  const pendingVoiceSelectionRef = useRef<{ unit: string; quantity: number } | null>(null);

  // Phase 4: Pricing tiers, policies, and manual override states
  const [tiers, setTiers] = useState<ProductPriceTier[]>([]);
  const [policy, setPolicy] = useState<StorePricingPolicy>(DEFAULT_STORE_POLICY);
  const [enableOverride, setEnableOverride] = useState(false);
  const [overridePrice, setOverridePrice] = useState<string>('');
  const [overrideReason, setOverrideReason] = useState<string>('');

  useEffect(() => {
    if (currentStore?.id) {
      setTiers(StorageService.getPriceTiers(currentStore.id));
      setPolicy(StorageService.getPricingPolicy(currentStore.id));
    }
  }, [currentStore?.id]);

  // Pre-fill cart when opened from Live Counter customer slot. The signature
  // prevents a background inventory refresh from re-prefilling the cart and
  // wiping manual edits while the modal is open.
  const prefillSignature = useMemo(
    () =>
      initialItems && initialItems.length > 0
        ? initialItems
            .map((entry) => `${entry.itemId}|${entry.quantity}|${entry.unit}`)
            .join('::')
        : '',
    [initialItems]
  );
  const appliedPrefillRef = useRef<string | null>(null);

  useEffect(() => {
    if (!isOpen) {
      appliedPrefillRef.current = null;
      return;
    }
    if (!prefillSignature || !initialItems || initialItems.length === 0) return;
    if (appliedPrefillRef.current === prefillSignature) return;

    const prefilled: BillingLineItem[] = [];
    const skipped: string[] = [];
    const userRole = user?.role || 'cashier';

    for (const entry of initialItems) {
      if (!Number.isFinite(entry.quantity) || entry.quantity <= 0) continue;
      const inv = items.find((i) => i.id === entry.itemId);
      if (!inv) {
        skipped.push(entry.name || entry.itemId);
        continue;
      }
      try {
        const calc = SalesService.calculateLineTotal(entry.quantity, entry.unit, inv, {
          tiers,
          policy,
          userRole,
        });
        prefilled.push({
          id: createUuid(),
          itemId: inv.id,
          name: inv.name,
          quantity: entry.quantity,
          unit: entry.unit,
          unitFactor: calc.unitFactor,
          baseUnit: calc.baseUnit,
          quantityBase: calc.quantityBase,
          stockUnit: calc.stockUnit,
          stockUnitFactor: calc.stockUnitFactor,
          stockDelta: calc.stockDelta,
          saleUnit: calc.saleUnit,
          saleUnitFactor: calc.saleUnitFactor,
          unitPrice: calc.unitPrice,
          originalPrice: calc.originalPrice,
          discount: calc.discount,
          total: calc.total,
          savings: calc.savings,
          appliedPriceType: calc.appliedPriceType,
          priceTierId: calc.priceTierId,
          tierName: calc.tierName,
          overrideReason: calc.overrideReason,
          overrideBy: calc.overrideBy,
          marginPercent: calc.marginPercent,
        });
      } catch {
        skipped.push(inv.name);
      }
    }

    // On a cold start the local inventory cache can still be empty. Wait for
    // the first batch instead of marking these rows as permanently unbillable.
    if (prefilled.length === 0 && skipped.length > 0 && items.length === 0) {
      return;
    }

    appliedPrefillRef.current = prefillSignature;

    if (prefilled.length > 0) {
      setLineItems(prefilled);
    }
    if (skipped.length > 0) {
      setErrorBanner(
        t('dashboard.billingPrefillWarning', { items: skipped.join(', ') })
      );
    } else if (prefilled.length > 0) {
      setErrorBanner(null);
    }
  }, [isOpen, prefillSignature, initialItems, items, tiers, policy, user?.role, t]);

  const selectedItem = useMemo(
    () => items.find((i) => i.id === selectedItemId),
    [items, selectedItemId]
  );

  // Compatible units for the currently selected item
  const compatibleUnits = useMemo(() => {
    if (!selectedItem) return ['pcs'];
    return getCompatibleUnits(selectedItem);
  }, [selectedItem]);

  // When selected item changes, reset unit and overrides (unless pre-filled by voice)
  useEffect(() => {
    if (selectedItem) {
      const pending = pendingVoiceSelectionRef.current;
      pendingVoiceSelectionRef.current = null;
      const defaultUnit = selectedItem.sale_unit || selectedItem.unit || 'pcs';
      const units = getCompatibleUnits(selectedItem);
      if (pending && units.includes(pending.unit)) {
        setSelectedUnit(pending.unit);
        setQuantity(pending.quantity);
      } else if (pending) {
        setSelectedUnit(defaultUnit);
        setQuantity(pending.quantity);
      } else {
        setSelectedUnit(defaultUnit);
        setQuantity(1);
      }
      setErrorBanner(null);
      setEnableOverride(false);
      setOverridePrice('');
      setOverrideReason('');
    }
  }, [selectedItem]);

  // Translate unit label with English & Hindi fallback
  const getUnitLabel = (u: string) => {
    const trans = t(`units.${u}`);
    return trans && !trans.startsWith('units.') ? trans : u;
  };

  // Calculate cart quantities already committed for selected item
  const itemCartBaseQuantity = useMemo(() => {
    if (!selectedItem) return 0;
    return lineItems
      .filter((li) => li.itemId === selectedItem.id)
      .reduce((sum, li) => sum + (li.quantityBase || 0), 0);
  }, [selectedItem, lineItems]);

  // Current stock in base units
  const currentStockBase = useMemo(() => {
    if (!selectedItem) return 0;
    if (typeof selectedItem.current_stock_base === 'number') {
      return selectedItem.current_stock_base;
    }
    const factor = selectedItem.stock_unit_factor ?? (selectedItem.unit === 'kg' || selectedItem.unit === 'L' ? 1000 : 1);
    return Math.round(Number(selectedItem.current_stock || 0) * factor * 1000) / 1000;
  }, [selectedItem]);

  const availableBaseAfterCart = Math.max(0, currentStockBase - itemCartBaseQuantity);

  // Live calculation of line total, unit conversion, and tiered pricing
  const lineCalc = useMemo(() => {
    if (!selectedItem || quantity <= 0) return null;
    try {
      const manualOverride =
        enableOverride && overridePrice !== ''
          ? {
              unitPrice: parseFloat(overridePrice),
              reason: overrideReason || undefined,
            }
          : undefined;

      const userRole = user?.role || 'cashier';

      return SalesService.calculateLineTotal(quantity, selectedUnit, selectedItem, {
        tiers,
        policy,
        userRole,
        manualOverride,
      });
    } catch (err: any) {
      return { error: err.message };
    }
  }, [
    selectedItem,
    quantity,
    selectedUnit,
    enableOverride,
    overridePrice,
    overrideReason,
    tiers,
    policy,
    user?.role,
  ]);

  // Validation
  const isCalculationError = Boolean(lineCalc && 'error' in lineCalc);
  const isStockInsufficient = Boolean(
    lineCalc &&
    !('error' in lineCalc) &&
    lineCalc.quantityBase > availableBaseAfterCart
  );

  const billTotal = useMemo(
    () => sumMoney(lineItems.map((li) => li.total)),
    [lineItems]
  );

  const totalSavings = useMemo(
    () => sumMoney(lineItems.map((li) => li.savings || 0)),
    [lineItems]
  );

  const addLineItem = () => {
    if (
      !selectedItem ||
      quantity <= 0 ||
      !lineCalc ||
      'error' in lineCalc ||
      lineCalc.quantityBase > availableBaseAfterCart
    ) {
      return;
    }

    triggerHaptic(15);
    setErrorBanner(null);

    setLineItems((prev) => [
      ...prev,
      {
        id: createUuid(),
        itemId: selectedItem.id,
        name: selectedItem.name,
        quantity,
        unit: selectedUnit,
        unitFactor: lineCalc.unitFactor,
        baseUnit: lineCalc.baseUnit,
        quantityBase: lineCalc.quantityBase,
        stockUnit: lineCalc.stockUnit,
        stockUnitFactor: lineCalc.stockUnitFactor,
        stockDelta: lineCalc.stockDelta,
        saleUnit: lineCalc.saleUnit,
        saleUnitFactor: lineCalc.saleUnitFactor,
        unitPrice: lineCalc.unitPrice,
        originalPrice: lineCalc.originalPrice,
        discount: lineCalc.discount,
        total: lineCalc.total,
        savings: lineCalc.savings,
        appliedPriceType: lineCalc.appliedPriceType,
        priceTierId: lineCalc.priceTierId,
        tierName: lineCalc.tierName,
        overrideReason: lineCalc.overrideReason,
        overrideBy: lineCalc.overrideBy,
        marginPercent: lineCalc.marginPercent,
      },
    ]);

    setSelectedItemId('');
    setQuantity(1);
    setEnableOverride(false);
    setOverridePrice('');
    setOverrideReason('');
  };

  const removeLineItem = (id: string) => {
    triggerHaptic(15);
    setLineItems((prev) => prev.filter((li) => li.id !== id));
  };

  const buildLineItemFromMatch = (
    match: BillingStockMatch,
    cartSnapshot: BillingLineItem[] = lineItems
  ): { lineItem: BillingLineItem } | { error: string } => {
    try {
      const calc = SalesService.calculateLineTotal(
        match.quantity,
        match.unit,
        match.item,
        {
          tiers,
          policy,
          userRole: user?.role || 'cashier',
        }
      );

      const stockFactor =
        match.item.stock_unit_factor ??
        (match.item.unit === 'kg' || match.item.unit === 'L' ? 1000 : 1);
      const stockBase =
        typeof match.item.current_stock_base === 'number'
          ? match.item.current_stock_base
          : Math.round(Number(match.item.current_stock || 0) * stockFactor * 1000) / 1000;
      const alreadyInCartBase = cartSnapshot
        .filter((li) => li.itemId === match.item.id)
        .reduce((sum, li) => sum + (li.quantityBase || 0), 0);
      const remainingBase = Math.max(0, stockBase - alreadyInCartBase);

      if (calc.quantityBase > remainingBase) {
        return {
          error:
            t('voice.billingInsufficientStock', {
              item: match.item.name,
              requested: `${formatQuantity(match.quantity)} ${getUnitLabel(match.unit)}`,
              available: `${formatQuantity(match.availableInUnit)} ${getUnitLabel(match.unit)}`,
            }) ||
            `Insufficient stock for ${match.item.name}: requested ${formatQuantity(match.quantity)} ${getUnitLabel(match.unit)}, available ${formatQuantity(match.availableInUnit)} ${getUnitLabel(match.unit)}.`,
        };
      }

      return {
        lineItem: {
          id: createUuid(),
          itemId: match.item.id,
          name: match.item.name,
          quantity: match.quantity,
          unit: match.unit,
          unitFactor: calc.unitFactor,
          baseUnit: calc.baseUnit,
          quantityBase: calc.quantityBase,
          stockUnit: calc.stockUnit,
          stockUnitFactor: calc.stockUnitFactor,
          stockDelta: calc.stockDelta,
          saleUnit: calc.saleUnit,
          saleUnitFactor: calc.saleUnitFactor,
          unitPrice: calc.unitPrice,
          originalPrice: calc.originalPrice,
          discount: calc.discount,
          total: calc.total,
          savings: calc.savings,
          appliedPriceType: calc.appliedPriceType,
          priceTierId: calc.priceTierId,
          tierName: calc.tierName,
          overrideReason: calc.overrideReason,
          overrideBy: calc.overrideBy,
          marginPercent: calc.marginPercent,
        },
      };
    } catch (err: unknown) {
      return {
        error: err instanceof Error ? err.message : 'Unable to calculate price for matched item.',
      };
    }
  };

  const applyAlternativeMatch = (
    replaceLineId: string,
    alt: BillingStockMatch,
    transcript: string,
    productQuery?: string
  ) => {
    const res = buildLineItemFromMatch(alt);
    if ('error' in res) {
      pendingVoiceSelectionRef.current = { unit: alt.unit, quantity: alt.quantity };
      setSelectedItemId(alt.item.id);
      setVoiceFeedback({
        type: 'warning',
        message: res.error,
        transcript,
      });
      return;
    }

    if (productQuery) {
      saveLearnedVoiceAlias(currentStore.id, productQuery, alt.item.id);
    }

    triggerHaptic(15);
    setLineItems((prev) =>
      prev.map((li) => (li.id === replaceLineId ? res.lineItem : li))
    );
    setVoiceFeedback({
      type: 'added',
      message:
        t('voice.billingAdded', {
          item: alt.item.name,
          qty: formatQuantity(alt.quantity),
          unit: getUnitLabel(alt.unit),
        }) || `Added ${alt.item.name} — Qty: ${formatQuantity(alt.quantity)} ${getUnitLabel(alt.unit)}`,
      transcript,
      onUndo: () => {
        removeLineItem(res.lineItem.id);
        setVoiceFeedback(null);
      },
    });
  };

  const handleVoiceAction = (
    action: NonNullable<ReturnType<typeof parseVoiceBillingAction>>,
    transcript: string
  ) => {
    if (action === 'undo') {
      if (lineItems.length === 0) {
        setVoiceFeedback({
          type: 'warning',
          message: t('voice.actionNothingToUndo') || 'Nothing to undo in the current bill.',
          transcript,
        });
        return;
      }
      const removed = lineItems[lineItems.length - 1];
      triggerHaptic(15);
      setLineItems((prev) => prev.slice(0, -1));
      setVoiceFeedback({
        type: 'added',
        message:
          t('voice.actionUndone', { item: removed.name }) ||
          `Removed last item: ${removed.name}`,
        transcript,
      });
      return;
    }

    if (action === 'set_cash') {
      triggerHaptic(15);
      setPaymentMethod('cash');
      setVoiceFeedback({
        type: 'added',
        message: t('voice.actionPaymentCash') || 'Payment method set to Cash.',
        transcript,
      });
      return;
    }

    if (action === 'set_upi') {
      triggerHaptic(15);
      setPaymentMethod('upi');
      setVoiceFeedback({
        type: 'added',
        message: t('voice.actionPaymentUpi') || 'Payment method set to UPI / QR.',
        transcript,
      });
      return;
    }

    if (action === 'complete_bill') {
      if (lineItems.length === 0) {
        setVoiceFeedback({
          type: 'warning',
          message: t('voice.actionEmptyBill') || 'Add at least one item before completing the bill.',
          transcript,
        });
        return;
      }
      triggerHaptic(20);
      setVoiceFeedback({
        type: 'added',
        message: t('voice.actionCompletingBill') || 'Completing bill…',
        transcript,
      });
      void completeSale();
      return;
    }

    if (typeof action === 'object' && action.type === 'remove_item') {
      const q = action.productQuery.trim().toLowerCase();
      const idx = [...lineItems]
        .reverse()
        .findIndex((li) => li.name.toLowerCase().includes(q));
      if (idx === -1) {
        setVoiceFeedback({
          type: 'warning',
          message:
            t('voice.actionItemNotInCart', { query: action.productQuery }) ||
            `"${action.productQuery}" is not in the current bill.`,
          transcript,
        });
        return;
      }
      const actualIdx = lineItems.length - 1 - idx;
      const target = lineItems[actualIdx];
      triggerHaptic(15);
      setLineItems((prev) => prev.filter((_, i) => i !== actualIdx));
      setVoiceFeedback({
        type: 'added',
        message:
          t('voice.actionRemovedItem', { item: target.name }) ||
          `Removed ${target.name} from bill.`,
        transcript,
      });
    }
  };

  const handleVoiceCommand = (transcript: string) => {
    const action = parseVoiceBillingAction(transcript);
    if (action) {
      handleVoiceAction(action, transcript);
      return;
    }

    const learnedAliases = getLearnedVoiceAliases(currentStore.id);
    const segments = splitVoiceBillingCommands(transcript);
    const commandSegments = segments.length > 0 ? segments : [transcript];

    if (commandSegments.length === 1) {
      const command = parseVoiceBillingCommand(commandSegments[0]);
      if (!command) {
        setVoiceFeedback({
          type: 'error',
          message:
            t('voice.billingCommandNotUnderstood') ||
            `Could not understand "${transcript}". Try saying e.g. "3 lit milk" or "2 kg atta".`,
          transcript,
        });
        return;
      }

      const resolution = matchVoiceCommandToStock(command, items, lineItems, {
        learnedAliases,
      });
      if (!resolution.bestMatch) {
        setVoiceFeedback({
          type: 'error',
          message:
            t('voice.billingNoStockMatch', { query: command.productQuery }) ||
            `No in-stock item matched "${command.productQuery}".`,
          transcript,
        });
        return;
      }

      const best = resolution.bestMatch;

      if (best.needsQuantityInput) {
        pendingVoiceSelectionRef.current = {
          unit: best.unit,
          quantity: 1,
        };
        setSelectedItemId(best.item.id);
        setVoiceFeedback({
          type: 'warning',
          message:
            t('voice.billingAskQuantity', {
              item: best.item.name,
              available: `${formatQuantity(best.availableInUnit)} ${getUnitLabel(best.unit)}`,
            }) ||
            `Selected ${best.item.name} (In stock: ${formatQuantity(best.availableInUnit)} ${getUnitLabel(best.unit)}). Please enter or speak quantity.`,
          transcript,
        });
        return;
      }

      if (best.isExpired) {
        pendingVoiceSelectionRef.current = {
          unit: best.unit,
          quantity: best.quantity,
        };
        setSelectedItemId(best.item.id);
        setVoiceFeedback({
          type: 'error',
          message:
            t('voice.billingExpiredWarning', {
              item: best.item.name,
              date: best.item.expiry_date || '',
            }) ||
            `Cannot auto-bill expired item: ${best.item.name} (Expired: ${best.item.expiry_date || 'N/A'}).`,
          transcript,
        });
        return;
      }

      const built = buildLineItemFromMatch(best, lineItems);

      if ('error' in built) {
        pendingVoiceSelectionRef.current = {
          unit: best.unit,
          quantity: best.quantity,
        };
        setSelectedItemId(best.item.id);
        setVoiceFeedback({
          type: 'warning',
          message: built.error,
          transcript,
          alternatives: resolution.alternatives.map((alt) => ({
            id: alt.item.id,
            label: `${alt.item.name} (${formatQuantity(alt.quantity)} ${getUnitLabel(alt.unit)})`,
            onSelect: () => {
              saveLearnedVoiceAlias(currentStore.id, command.productQuery, alt.item.id);
              pendingVoiceSelectionRef.current = {
                unit: alt.unit,
                quantity: alt.quantity,
              };
              setSelectedItemId(alt.item.id);
            },
          })),
        });
        return;
      }

      triggerHaptic(15);
      setErrorBanner(null);
      setLineItems((prev) => [...prev, built.lineItem]);
      const expiryNote =
        best.daysUntilExpiry !== null && best.daysUntilExpiry > 0 && best.daysUntilExpiry < 7
          ? ` • ${t('voice.expiringSoonNote', { days: String(best.daysUntilExpiry) }) || `Expiring in ${best.daysUntilExpiry}d`}`
          : '';
      setVoiceFeedback({
        type: 'added',
        message:
          (t('voice.billingAdded', {
            item: best.item.name,
            qty: formatQuantity(best.quantity),
            unit: getUnitLabel(best.unit),
          }) ||
            `Added ${best.item.name} — Qty: ${formatQuantity(best.quantity)} ${getUnitLabel(best.unit)}`) +
          expiryNote,
        transcript,
        onUndo: () => {
          removeLineItem(built.lineItem.id);
          setVoiceFeedback(null);
        },
        alternatives: resolution.alternatives.map((alt) => ({
          id: alt.item.id,
          label: `${alt.item.name} × ${formatQuantity(alt.quantity)}`,
          onSelect: () =>
            applyAlternativeMatch(
              built.lineItem.id,
              alt,
              transcript,
              command.productQuery
            ),
        })),
      });
      return;
    }

    // Multi-item utterance: iterate each segment, tracking virtual cart stock across segments
    let virtualCart = [...lineItems];
    const addedEntries: Array<{ lineItem: BillingLineItem; best: BillingStockMatch }> = [];
    const issueMessages: string[] = [];

    for (const segment of commandSegments) {
      const command = parseVoiceBillingCommand(segment);
      if (!command) {
        issueMessages.push(
          t('voice.billingCommandNotUnderstood') || `Could not understand "${segment}".`
        );
        continue;
      }

      const resolution = matchVoiceCommandToStock(command, items, virtualCart, {
        learnedAliases,
      });
      if (!resolution.bestMatch) {
        issueMessages.push(
          t('voice.billingNoStockMatch', { query: command.productQuery }) ||
            `No in-stock item matched "${command.productQuery}".`
        );
        continue;
      }

      const best = resolution.bestMatch;
      if (best.needsQuantityInput) {
        issueMessages.push(
          t('voice.billingAskQuantity', {
            item: best.item.name,
            available: `${formatQuantity(best.availableInUnit)} ${getUnitLabel(best.unit)}`,
          }) || `Quantity needed for ${best.item.name}.`
        );
        continue;
      }

      if (best.isExpired) {
        issueMessages.push(
          t('voice.billingExpiredWarning', {
            item: best.item.name,
            date: best.item.expiry_date || '',
          }) || `Expired: ${best.item.name}.`
        );
        continue;
      }

      const built = buildLineItemFromMatch(best, virtualCart);
      if ('error' in built) {
        issueMessages.push(built.error);
        continue;
      }

      virtualCart = [...virtualCart, built.lineItem];
      addedEntries.push({ lineItem: built.lineItem, best });
    }

    if (addedEntries.length > 0) {
      triggerHaptic(15);
      setErrorBanner(null);
      const addedIds = new Set(addedEntries.map((e) => e.lineItem.id));
      setLineItems((prev) => [...prev, ...addedEntries.map((e) => e.lineItem)]);

      const summaryList = addedEntries
        .map(
          (e) =>
            `${e.best.item.name} (${formatQuantity(e.best.quantity)} ${getUnitLabel(e.best.unit)})`
        )
        .join(', ');
      const baseSummary =
        t('voice.multiAddedSummary', {
          count: String(addedEntries.length),
          items: summaryList,
        }) || `Added ${addedEntries.length} items: ${summaryList}`;
      const issueSuffix =
        issueMessages.length > 0 ? ` • ${issueMessages.join(' ')}` : '';

      setVoiceFeedback({
        type: issueMessages.length > 0 ? 'warning' : 'added',
        message: `${baseSummary}${issueSuffix}`,
        transcript,
        onUndo: () => {
          triggerHaptic(15);
          setLineItems((prev) => prev.filter((li) => !addedIds.has(li.id)));
          setVoiceFeedback(null);
        },
      });
    } else {
      setVoiceFeedback({
        type: 'error',
        message:
          issueMessages[0] ||
          t('voice.billingCommandNotUnderstood') ||
          `Could not understand "${transcript}".`,
        transcript,
      });
    }
  };

  const completeSale = async () => {
    if (lineItems.length === 0 || isProcessing) return;
    setIsProcessing(true);
    setErrorBanner(null);
    const billedItems = lineItems.map((li) => ({
      itemId: li.itemId,
      unit: li.unit,
    }));

    try {
      await SalesService.recordSale({
        store_id: currentStore.id,
        items: lineItems.map((li) => ({
          id: li.id,
          item_id: li.itemId,
          name: li.name,
          quantity: li.quantity,
          unit: li.unit,
          unit_factor: li.unitFactor,
          base_unit: li.baseUnit,
          quantity_base: li.quantityBase,
          stock_unit: li.stockUnit,
          stock_unit_factor: li.stockUnitFactor,
          sale_unit: li.saleUnit,
          sale_unit_factor: li.saleUnitFactor,
          unit_price: li.unitPrice,
          original_price: li.originalPrice,
          discount: li.discount,
          total: li.total,
          applied_price_type: li.appliedPriceType,
          price_tier_id: li.priceTierId,
          override_reason: li.overrideReason,
          override_by: li.overrideBy,
          margin_percent: li.marginPercent,
        })),
        total_amount: billTotal,
        payment_method: paymentMethod,
        created_by: user?.id,
        user_role: user?.role || 'cashier',
      });

      // Update inventory items in context
      await refreshItems();
      onBillCompleted?.(billedItems);

      const amount = formatCurrency(billTotal);
      toast.success(
        (t('dashboard.billingSuccess') || 'Sale completed successfully! ₹{{amount}} received.').replace(
          '{{amount}}',
          amount
        )
      );

      setLineItems([]);
      setSelectedItemId('');
      setQuantity(1);
      setVoiceFeedback(null);
      onClose();
    } catch (error: any) {
      console.error('Sale failed:', error);
      setErrorBanner(error.message || 'Sale failed. Please verify stock.');
      toast.error('messages.genericError');
    } finally {
      setIsProcessing(false);
    }
  };

  if (!isOpen || typeof document === 'undefined') return null;

  // Portal to <body> and sit above the mobile bottom navigation (z-50). When
  // rendered inside the portal layout, the nav used to paint over this modal
  // and swallow taps on "Record & Issue Receipt".
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 bg-slate-900/50 backdrop-blur-2xs z-[100] flex items-center justify-center p-3 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Receipt Header */}
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50/80 dark:bg-slate-800/60">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-[#1E3A8A] text-white flex items-center justify-center shadow-2xs">
              <Receipt className="w-4 h-4 stroke-[1.5px]" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-[#1E293B] dark:text-white flex items-center gap-2">
                <span>{t('dashboard.billingModalTitle') || 'POS Counter Register'}</span>
                {customerLabel && (
                  <span className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-700">
                    {customerLabel}
                  </span>
                )}
              </h2>
              <p className="text-[10px] text-[#64748B] dark:text-slate-400 font-mono">
                {currentStore.name || 'Store Branch'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-[#1E293B] dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Form Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3.5">
          {errorBanner && (
            <div className="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 flex items-start gap-2 text-rose-700 dark:text-rose-300 text-xs">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorBanner}</span>
            </div>
          )}

          {/* Voice Quick Bill */}
          <VoiceBillingBar
            onCommand={handleVoiceCommand}
            feedback={voiceFeedback}
            disabled={isProcessing}
          />

          {/* Select Product */}
          <div>
            <label className="block text-[11px] font-medium text-[#64748B] dark:text-slate-400 mb-1">
              {t('dashboard.billingProduct') || 'Select Item'}
            </label>
            <select
              value={selectedItemId}
              onChange={(e) => setSelectedItemId(e.target.value)}
              className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-[#1E293B] dark:text-white outline-none focus:border-[#1E3A8A] dark:focus:border-blue-500 transition-colors"
            >
              <option value="">-- Choose in-stock item --</option>
              {items
                .filter((i) => Number(i.current_stock_base ?? i.current_stock) > 0)
                .map((item) => {
                  const saleUnit = item.sale_unit || item.unit || 'pcs';
                  return (
                    <option key={item.id} value={item.id}>
                      {item.name} — {formatCurrency(Number(item.selling_price))} / {getUnitLabel(saleUnit)} (In Stock: {formatQuantity(item.current_stock)} {getUnitLabel(item.unit)})
                    </option>
                  );
                })}
            </select>
          </div>

          {/* Unit, Quantity & Tiered Pricing Configuration */}
          {selectedItem && (
            <div className="space-y-2.5 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800">
              <div className="flex items-center justify-between text-xs text-[#64748B] dark:text-slate-400">
                <span className="font-medium text-[#1E293B] dark:text-slate-200">
                  {selectedItem.name}
                </span>
                <span className="font-mono">
                  Base: {formatCurrency(Number(selectedItem.selling_price))} / {getUnitLabel(selectedItem.sale_unit || selectedItem.unit || 'pcs')}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2">
                {/* Unit Selector */}
                <div>
                  <label className="block text-[10px] font-medium text-[#64748B] dark:text-slate-400 mb-1">
                    Sale Unit
                  </label>
                  <select
                    value={selectedUnit}
                    onChange={(e) => setSelectedUnit(e.target.value)}
                    className="w-full h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-[#1E293B] dark:text-white outline-none focus:border-[#1E3A8A]"
                  >
                    {compatibleUnits.map((u) => (
                      <option key={u} value={u}>
                        {getUnitLabel(u)} ({u})
                      </option>
                    ))}
                  </select>
                </div>

                {/* Quantity Input */}
                <div>
                  <label className="block text-[10px] font-medium text-[#64748B] dark:text-slate-400 mb-1">
                    Quantity
                  </label>
                  <div className="flex items-center bg-white dark:bg-slate-800 rounded-lg border border-slate-200 dark:border-slate-700">
                    <button
                      type="button"
                      onClick={() => setQuantity(Math.max(0.1, Math.round((quantity - 0.5) * 100) / 100))}
                      className="p-1.5 text-slate-600 dark:text-slate-300 hover:text-[#1E293B] dark:hover:text-white transition-colors"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>
                    <input
                      type="number"
                      step="any"
                      min="0.001"
                      value={quantity}
                      onChange={(e) => {
                        const val = parseFloat(e.target.value);
                        setQuantity(isNaN(val) ? 0 : val);
                      }}
                      className="w-full text-center bg-transparent text-xs font-mono font-semibold text-[#1E293B] dark:text-white outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setQuantity(Math.round((quantity + 0.5) * 100) / 100)}
                      className="p-1.5 text-slate-600 dark:text-slate-300 hover:text-[#1E293B] dark:hover:text-white transition-colors"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>

              {/* Quick Fraction Presets */}
              <div className="flex items-center gap-1.5 pt-1">
                <span className="text-[10px] text-slate-500 font-medium">Quick:</span>
                {[0.25, 0.5, 1, 2, 5].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setQuantity(preset)}
                    className={`px-2 py-0.5 rounded text-[10px] font-mono transition-colors ${
                      quantity === preset
                        ? 'bg-[#1E3A8A] text-white font-semibold'
                        : 'bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100'
                    }`}
                  >
                    {preset} {getUnitLabel(selectedUnit)}
                  </button>
                ))}
              </div>

              {/* Phase 4: Applied Pricing Tier or Promo Badge */}
              {lineCalc && !('error' in lineCalc) && (
                <div className="pt-2">
                  {lineCalc.appliedPriceType === 'promo' && (
                    <div className="p-2 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 flex items-center justify-between text-xs text-amber-800 dark:text-amber-300">
                      <div className="flex items-center gap-1.5 font-medium">
                        <Tag className="w-3.5 h-3.5 text-amber-600" />
                        <span>{t('pricing.promoApplied') || 'Special Offer'}: {formatCurrency(lineCalc.unitPrice)} / {getUnitLabel(selectedUnit)}</span>
                      </div>
                      {lineCalc.savings > 0 && (
                        <span className="font-semibold text-blue-700 dark:text-blue-400">
                          {t('pricing.savingsLabel', { amount: formatCurrency(lineCalc.savings) }) || `Saved ${formatCurrency(lineCalc.savings)}`}
                        </span>
                      )}
                    </div>
                  )}

                  {lineCalc.appliedPriceType === 'tier' && (
                    <div className="p-2 rounded-lg bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900/60 flex items-center justify-between text-xs text-blue-800 dark:text-blue-300">
                      <div className="flex items-center gap-1.5 font-medium">
                        <Tag className="w-3.5 h-3.5 text-blue-600" />
                        <span>{lineCalc.tierName || (t('pricing.tierApplied') || 'Bulk Tier')}: {formatCurrency(lineCalc.unitPrice)} / {getUnitLabel(selectedUnit)}</span>
                      </div>
                      {lineCalc.savings > 0 && (
                        <span className="font-semibold text-blue-700 dark:text-blue-400">
                          {t('pricing.savingsLabel', { amount: formatCurrency(lineCalc.savings) }) || `Saved ${formatCurrency(lineCalc.savings)}`}
                        </span>
                      )}
                    </div>
                  )}

                  {/* Manual Override Accordion */}
                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={() => setEnableOverride(!enableOverride)}
                      className="text-[11px] text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 flex items-center gap-1 transition-colors"
                    >
                      <Edit3 className="w-3 h-3" />
                      <span>{enableOverride ? 'Cancel Price Override' : (t('pricing.overridePrompt') || 'Custom Price / Override')}</span>
                    </button>

                    {enableOverride && (
                      <div className="mt-2 p-2.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 space-y-2 text-xs">
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[10px] font-medium text-slate-500 mb-0.5">
                              Override Price (₹ / {getUnitLabel(selectedUnit)})
                            </label>
                            <input
                              type="number"
                              step="any"
                              value={overridePrice}
                              placeholder={String(lineCalc.unitPrice)}
                              onChange={(e) => setOverridePrice(e.target.value)}
                              className="w-full h-7 px-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-xs"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-medium text-slate-500 mb-0.5">
                              {t('pricing.overrideReason') || 'Override Reason'}
                            </label>
                            <input
                              type="text"
                              value={overrideReason}
                              placeholder={t('pricing.overrideReasonPlaceholder') || 'e.g. VIP discount'}
                              onChange={(e) => setOverrideReason(e.target.value)}
                              className="w-full h-7 px-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                            />
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Real-time Converted Stock Impact & Line Pricing */}
              {lineCalc && !('error' in lineCalc) && (
                <div className="pt-2 border-t border-slate-200 dark:border-slate-700 space-y-1 text-[11px]">
                  <div className="flex items-center justify-between text-slate-600 dark:text-slate-300">
                    <span className="flex items-center gap-1">
                      <Layers className="w-3 h-3 text-[#1E3A8A] dark:text-blue-400" />
                      <span>Stock Impact:</span>
                    </span>
                    <span className="font-mono">
                      Deducts <strong className="text-[#1E293B] dark:text-white">{formatQuantity(lineCalc.stockDelta)} {getUnitLabel(lineCalc.stockUnit)}</strong> ({formatQuantity(lineCalc.quantityBase)} {getUnitLabel(lineCalc.baseUnit)} base)
                    </span>
                  </div>

                  <div className="flex items-center justify-between text-slate-600 dark:text-slate-300">
                    <span>Available In Stock:</span>
                    <span className="font-mono">
                      {formatQuantity(availableBaseAfterCart)} {getUnitLabel(lineCalc.baseUnit)} base
                    </span>
                  </div>

                  <div className="flex items-center justify-between font-semibold pt-1 text-[#1E293B] dark:text-white">
                    <span>Line Total:</span>
                    <span className="font-mono text-blue-700 dark:text-blue-400">
                      {formatCurrency(lineCalc.total)}
                    </span>
                  </div>
                </div>
              )}

              {isCalculationError && (
                <p className="text-[11px] text-rose-600 dark:text-rose-400">
                  {(lineCalc as any).error}
                </p>
              )}

              {isStockInsufficient && (
                <p className="text-[11px] text-rose-600 dark:text-rose-400 font-medium flex items-center gap-1">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    Insufficient stock! Available: {formatQuantity(availableBaseAfterCart)} {lineCalc && !('error' in lineCalc) ? getUnitLabel(lineCalc.baseUnit) : 'base units'}
                  </span>
                </p>
              )}

              <button
                type="button"
                onClick={addLineItem}
                disabled={!selectedItem || quantity <= 0 || isCalculationError || isStockInsufficient}
                className="w-full h-8 px-3 rounded-lg bg-[#1E3A8A] hover:bg-[#1D4ED8] dark:bg-blue-700 dark:hover:bg-blue-600 text-white text-xs font-semibold disabled:opacity-40 disabled:cursor-not-allowed transition-colors active:scale-[0.98] shadow-2xs"
              >
                Add To Bill
              </button>
            </div>
          )}

          {/* Line Items Table */}
          {lineItems.length > 0 && (
            <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
              <table className="w-full text-left">
                <thead className="bg-slate-50 dark:bg-slate-800/80 text-[#64748B] dark:text-slate-400 font-medium text-[11px] border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="text-left px-2.5 py-1.5 font-medium">Item</th>
                    <th className="text-center px-1.5 py-1.5 font-medium">Qty / Unit</th>
                    <th className="text-right px-2.5 py-1.5 font-medium">Base Impact</th>
                    <th className="text-right px-2.5 py-1.5 font-medium">Amount</th>
                    <th className="w-6" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                  {lineItems.map((li) => (
                    <tr key={li.id}>
                      <td className="px-2.5 py-2 text-[#1E293B] dark:text-slate-200">
                        <div className="flex items-center gap-1">
                          <span className="font-medium truncate max-w-[110px]">{li.name}</span>
                          {li.appliedPriceType === 'promo' && (
                            <span className="px-1 py-0.2 rounded bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-300 text-[9px] font-semibold">Promo</span>
                          )}
                          {li.appliedPriceType === 'tier' && (
                            <span className="px-1 py-0.2 rounded bg-blue-100 text-blue-800 dark:bg-blue-900/60 dark:text-blue-300 text-[9px] font-semibold">Tier</span>
                          )}
                          {li.appliedPriceType === 'manual_override' && (
                            <span className="px-1 py-0.2 rounded bg-purple-100 text-purple-800 dark:bg-purple-900/60 dark:text-purple-300 text-[9px] font-semibold">Override</span>
                          )}
                        </div>
                        <div className="text-[10px] text-slate-500">
                          @{formatCurrency(li.unitPrice)} / {getUnitLabel(li.saleUnit)}
                          {li.savings > 0 && (
                            <span className="ml-1 text-blue-600 dark:text-blue-400 font-medium">
                              (Saved {formatCurrency(li.savings)})
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-1.5 py-2 text-center text-[#64748B] dark:text-slate-400 tabular-nums">
                        <span className="font-semibold text-[#1E293B] dark:text-white">
                          {formatQuantity(li.quantity)}
                        </span>{' '}
                        <span>{getUnitLabel(li.unit)}</span>
                      </td>
                      <td className="px-2.5 py-2 text-right text-[11px] font-mono text-slate-600 dark:text-slate-400">
                        -{formatQuantity(li.quantityBase)} {getUnitLabel(li.baseUnit)}
                      </td>
                      <td className="px-2.5 py-2 text-right font-semibold text-[#1E293B] dark:text-white tabular-nums">
                        {formatCurrency(li.total)}
                      </td>
                      <td className="pr-2 py-2 text-right">
                        <button
                          type="button"
                          onClick={() => removeLineItem(li.id)}
                          className="p-1 rounded text-slate-400 hover:text-rose-600 transition-colors"
                          aria-label="Remove item"
                        >
                          <Trash2 className="w-3.5 h-3.5 stroke-[1.5px]" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Payment Method Selector */}
          <div>
            <label className="block text-[11px] font-medium text-[#64748B] dark:text-slate-400 mb-1.5">
              Payment Method
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setPaymentMethod('cash')}
                className={`flex items-center justify-center gap-2 py-2 px-3 rounded-lg border text-xs font-medium transition-colors ${
                  paymentMethod === 'cash'
                    ? 'border-[#1E3A8A] bg-[#1E3A8A]/10 dark:bg-blue-950/50 text-[#1E3A8A] dark:text-blue-400 font-semibold'
                    : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <Banknote className="w-3.5 h-3.5 stroke-[1.5px]" />
                <span>Cash Galla</span>
              </button>
              <button
                type="button"
                onClick={() => setPaymentMethod('upi')}
                className={`flex items-center justify-center gap-2 py-2 px-3 rounded-lg border text-xs font-medium transition-colors ${
                  paymentMethod === 'upi'
                    ? 'border-[#1E3A8A] bg-[#1E3A8A]/10 dark:bg-blue-950/50 text-[#1E3A8A] dark:text-blue-400 font-semibold'
                    : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <QrCode className="w-3.5 h-3.5 stroke-[1.5px]" />
                <span>UPI / QR</span>
              </button>
            </div>
          </div>
        </div>

        {/* Footer Total & Complete */}
        <div
          className="p-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/60 space-y-2.5"
          style={{ paddingBottom: 'max(1rem, env(safe-area-inset-bottom))' }}
        >
          <div className="flex items-baseline justify-between">
            <div>
              <span className="text-xs font-medium text-[#64748B] dark:text-slate-400">
                Total Payable
              </span>
              {totalSavings > 0 && (
                <span className="ml-2 text-[11px] font-semibold text-blue-700 dark:text-blue-400">
                  (Total Saved {formatCurrency(totalSavings)})
                </span>
              )}
            </div>
            <span className="text-xl font-bold font-mono tabular-nums text-[#1E3A8A] dark:text-blue-400">
              {formatCurrency(billTotal)}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                triggerHaptic(10);
                void printPosReceipt();
              }}
              disabled={lineItems.length === 0}
              title="Print Receipt (Ctrl+P)"
              className="h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors disabled:opacity-40 disabled:cursor-not-allowed active:scale-[0.98]"
            >
              <Printer className="w-4 h-4 stroke-[1.75px]" />
              <span className="hidden sm:inline">Print</span>
            </button>
            <button
              type="button"
              onClick={completeSale}
              disabled={lineItems.length === 0 || isProcessing}
              className="flex-1 h-10 rounded-lg bg-[#1E3A8A] hover:bg-[#1D4ED8] dark:bg-blue-700 dark:hover:bg-blue-600 text-white font-semibold text-xs flex items-center justify-center gap-2 transition-colors disabled:opacity-40 disabled:cursor-not-allowed active:scale-[0.98] shadow-2xs"
            >
              <Check className="w-4 h-4 stroke-[2px]" />
              <span>
                {isProcessing ? 'Processing…' : `Record & Issue Receipt (${formatCurrency(billTotal)})`}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
