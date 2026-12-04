'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Users,
  Plus,
  Minus,
  Trash2,
  Receipt,
  Banknote,
  QrCode,
  ExternalLink,
  Pin,
  Undo2,
  Sparkles,
  CheckCircle2,
  ArrowLeft,
} from 'lucide-react';
import Link from 'next/link';
import { useLanguage } from '@/context/LanguageContext';
import { useInventory } from '@/context/InventoryContext';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { triggerHaptic } from '@/lib/utils';
import { roundHalfAwayFromZero, sumMoney } from '@/lib/currency';
import { formatQuantity } from '@/lib/quantity';
import { SalesService } from '@/lib/sales-service';
import { StorageService } from '@/lib/storage';
import { createUuid } from '@/lib/uuid';
import {
  VoiceBillingBar,
  type VoiceBillingFeedback,
} from '@/components/voice/VoiceBillingBar';
import {
  extractPassiveVoiceCommands,
} from '@/lib/voice/billing-command';
import { getLearnedVoiceAliases } from '@/lib/voice/voice-aliases';
import {
  type LiveCounterState,
  type LiveCustomerSlot,
  loadLiveCounterState,
  saveLiveCounterState,
  subscribeLiveCounter,
  ensureCustomerSlot,
  createNextCustomerSlot,
  addMatchToCustomerSlot,
  updateSlotItemQuantity,
  removeSlotItem,
  clearCustomerSlot,
  removeBilledItemsFromSlot,
} from '@/lib/live-counter-store';
import {
  isDesktopApp,
  openLiveCounterWindow,
  setDesktopAlwaysOnTop,
} from '@/lib/desktop-bridge';
import { BillingModal } from '@/components/dashboard/BillingModal';

interface LiveCounterViewProps {
  isPopout?: boolean;
}

export function LiveCounterView({ isPopout = false }: LiveCounterViewProps) {
  const { t, formatCurrency } = useLanguage();
  const { items, refreshItems } = useInventory();
  const { currentStore, user } = useAuth();
  const toast = useToast();

  const [counterState, setCounterState] = useState<LiveCounterState>(() =>
    loadLiveCounterState()
  );
  const [undoStack, setUndoStack] = useState<LiveCounterState[]>([]);
  const [feedback, setFeedback] = useState<VoiceBillingFeedback | null>(null);
  const [ignoredText, setIgnoredText] = useState<string | null>(null);
  const [desktopMode, setDesktopMode] = useState(false);
  const [alwaysOnTop, setAlwaysOnTop] = useState(false);
  const [settlingSlot, setSettlingSlot] = useState<number | null>(null);

  // BillingModal handoff state
  const [billingSlot, setBillingSlot] = useState<LiveCustomerSlot | null>(null);

  // Ref for latest state in voice callbacks
  const stateRef = useRef(counterState);
  useEffect(() => {
    stateRef.current = counterState;
  }, [counterState]);

  useEffect(() => {
    setDesktopMode(isDesktopApp());
  }, []);

  // Subscribe to cross-window / cross-tab updates
  useEffect(() => {
    const unsub = subscribeLiveCounter((next) => {
      setCounterState(next);
    });
    return unsub;
  }, []);

  const commitState = useCallback(
    (updater: (prev: LiveCounterState) => LiveCounterState, recordUndo = true) => {
      setCounterState((prev) => {
        const next = updater(prev);
        if (recordUndo) {
          setUndoStack((u) => [...u.slice(-14), prev]);
        }
        saveLiveCounterState(next);
        return next;
      });
    },
    []
  );

  const handleUndo = useCallback(() => {
    setUndoStack((u) => {
      if (u.length === 0) return u;
      const previous = u[u.length - 1];
      setCounterState(previous);
      saveLiveCounterState(previous);
      setFeedback({
        type: 'added',
        message: t('counter.undone') || 'Last change undone.',
      });
      return u.slice(0, -1);
    });
  }, [t]);

  const handleVoiceCommand = useCallback(
    (transcript: string) => {
      const storeId = currentStore?.id;
      const learnedAliases = storeId ? getLearnedVoiceAliases(storeId) : {};

      const { events, ignoredSegments } = extractPassiveVoiceCommands(
        transcript,
        items,
        { learnedAliases, minScore: 0.72 }
      );

      if (events.length === 0) {
        if (ignoredSegments.length > 0) {
          setIgnoredText(ignoredSegments.join(' · '));
        }
        return;
      }

      setIgnoredText(ignoredSegments.length > 0 ? ignoredSegments.join(' · ') : null);

      let working = stateRef.current;
      const addedSummary: string[] = [];
      let billingTargetIndex: number | undefined;
      let shouldTriggerUndo = false;

      for (const ev of events) {
        if (ev.type === 'switch_customer') {
          working = ensureCustomerSlot(working, ev.customerIndex);
          addedSummary.push(`Switched → Customer ${working.activeSlotIndex}`);
        } else if (ev.type === 'new_customer') {
          working = createNextCustomerSlot(working);
          addedSummary.push(`New → Customer ${working.activeSlotIndex}`);
        } else if (ev.type === 'bill_customer') {
          billingTargetIndex = ev.customerIndex ?? working.activeSlotIndex;
        } else if (ev.type === 'action') {
          if (ev.action === 'undo') {
            shouldTriggerUndo = true;
          } else if (ev.action === 'complete_bill') {
            billingTargetIndex = working.activeSlotIndex;
          }
        } else if (ev.type === 'item') {
          working = addMatchToCustomerSlot(
            working,
            working.activeSlotIndex,
            ev.match
          );
          addedSummary.push(
            `C${working.activeSlotIndex}: ${ev.match.item.name} × ${ev.match.quantity} ${ev.match.unit}`
          );
        }
      }

      if (shouldTriggerUndo) {
        handleUndo();
        return;
      }

      if (working !== stateRef.current) {
        triggerHaptic(20);
        commitState(() => working, true);
      }

      if (addedSummary.length > 0) {
        setFeedback({
          type: 'added',
          message: addedSummary.join(' | '),
          transcript,
          onUndo: handleUndo,
        });
      }

      if (billingTargetIndex !== undefined) {
        const slot = working.slots.find((s) => s.index === billingTargetIndex);
        if (slot && slot.items.length > 0) {
          setBillingSlot(slot);
        }
      }
    },
    [commitState, currentStore?.id, handleUndo, items]
  );

  // Quick 1-tap Cash or UPI settle directly from a customer card
  const handleQuickSettle = async (
    slot: LiveCustomerSlot,
    method: 'cash' | 'upi'
  ) => {
    if (slot.items.length === 0 || settlingSlot !== null || !currentStore?.id) {
      return;
    }
    setSettlingSlot(slot.index);
    try {
      const tiers = StorageService.getPriceTiers(currentStore.id);
      const policy = StorageService.getPricingPolicy(currentStore.id);
      const userRole = user?.role || 'cashier';

      const saleItems = slot.items.map((li) => {
        const inv = items.find((i) => i.id === li.itemId);
        if (!inv) {
          throw new Error(`Item not found in inventory: ${li.name}`);
        }
        const calc = SalesService.calculateLineTotal(li.quantity, li.unit, inv, {
          tiers,
          policy,
          userRole,
        });
        return {
          id: createUuid(),
          item_id: inv.id,
          name: inv.name,
          quantity: li.quantity,
          unit: li.unit,
          unit_factor: calc.unitFactor,
          base_unit: calc.baseUnit,
          quantity_base: calc.quantityBase,
          stock_unit: calc.stockUnit,
          stock_unit_factor: calc.stockUnitFactor,
          sale_unit: calc.saleUnit,
          sale_unit_factor: calc.saleUnitFactor,
          unit_price: calc.unitPrice,
          original_price: calc.originalPrice,
          discount: calc.discount,
          total: calc.total,
          applied_price_type: calc.appliedPriceType,
          price_tier_id: calc.priceTierId,
          override_reason: calc.overrideReason,
          override_by: calc.overrideBy,
          margin_percent: calc.marginPercent,
        };
      });

      const totalAmount = sumMoney(saleItems.map((si) => si.total));

      await SalesService.recordSale({
        store_id: currentStore.id,
        items: saleItems,
        total_amount: totalAmount,
        payment_method: method,
        created_by: user?.id,
        user_role: userRole,
      });

      await refreshItems();
      commitState((prev) => clearCustomerSlot(prev, slot.index), false);
      triggerHaptic(25);
      toast.success(
        `${slot.label}: ${formatCurrency(totalAmount)} (${method.toUpperCase()})`
      );
    } catch (err: any) {
      toast.error(err?.message || 'Quick checkout failed');
    } finally {
      setSettlingSlot(null);
    }
  };

  const handlePopout = async () => {
    if (desktopMode) {
      await openLiveCounterWindow();
      return;
    }
    if (typeof window !== 'undefined') {
      window.open(
        '/counter?popout=1',
        'smartself-live-counter',
        'width=980,height=720,menubar=no,toolbar=no'
      );
    }
  };

  const handleToggleAlwaysOnTop = async () => {
    const next = !alwaysOnTop;
    setAlwaysOnTop(next);
    await setDesktopAlwaysOnTop(next);
  };

  const activeSlot = useMemo(
    () =>
      counterState.slots.find((s) => s.index === counterState.activeSlotIndex) ??
      counterState.slots[0],
    [counterState]
  );

  const billingInitialItems = useMemo(() => {
    if (!billingSlot) return undefined;
    return billingSlot.items.map((li) => ({
      itemId: li.itemId,
      name: li.name,
      quantity: li.quantity,
      unit: li.unit,
    }));
  }, [billingSlot]);

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 pb-24">
      {/* Top Bar - Desktop only (PortalLayout handles mobile header) */}
      <header className="hidden lg:sticky lg:top-0 lg:z-30 bg-white/95 dark:bg-slate-900/95 backdrop-blur border-b border-slate-200 dark:border-slate-800 px-4 py-3">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            {!isPopout && (
              <Link
                href="/"
                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                aria-label="Back to Dashboard"
              >
                <ArrowLeft className="w-4 h-4" />
              </Link>
            )}
            <div className="w-9 h-9 rounded-xl bg-[#14532D] text-white flex items-center justify-center shadow-xs">
              <Users className="w-4 h-4" />
            </div>
            <div>
              <h1 className="text-sm sm:text-base font-bold leading-tight">
                {t('counter.title') || 'Live Multi-Customer Counter'}
              </h1>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {t('counter.subtitle') ||
                  'Passive keyword capture · Tap a customer or say "Customer 2"'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {undoStack.length > 0 && (
              <button
                type="button"
                onClick={handleUndo}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-semibold flex items-center gap-1"
              >
                <Undo2 className="w-3.5 h-3.5" />
                <span>{t('counter.undo') || 'Undo'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() =>
                commitState((prev) => createNextCustomerSlot(prev, true), false)
              }
              className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold flex items-center gap-1 shadow-2xs"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{t('counter.addCustomer') || 'New Customer'}</span>
            </button>

            {isPopout && desktopMode && (
              <button
                type="button"
                onClick={handleToggleAlwaysOnTop}
                className={`px-2.5 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1 transition-colors ${
                  alwaysOnTop
                    ? 'bg-amber-100 dark:bg-amber-900/40 border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-200'
                    : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700'
                }`}
              >
                <Pin className="w-3.5 h-3.5" />
                <span>{t('counter.pinTop') || 'Pin'}</span>
              </button>
            )}

            {!isPopout && (
              <button
                type="button"
                onClick={handlePopout}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-semibold flex items-center gap-1"
                title={t('counter.popout') || 'Open Separate Window'}
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">
                  {t('counter.popout') || 'Separate Window'}
                </span>
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto p-4 space-y-4">
        {/* Passive Keyword Listener Bar */}
        <section className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-1.5 text-emerald-800 dark:text-emerald-300 font-semibold">
              <Sparkles className="w-3.5 h-3.5" />
              <span>
                {t('counter.activeTarget', {
                  customer: activeSlot?.label || 'Customer 1',
                }) || `Listening for: ${activeSlot?.label || 'Customer 1'}`}
              </span>
            </div>
            {ignoredText && (
              <span className="text-[11px] text-slate-400 dark:text-slate-500 truncate max-w-md">
                {t('counter.ignoredChatter') || 'Ignored chatter:'} &ldquo;
                {ignoredText}&rdquo;
              </span>
            )}
          </div>

          <VoiceBillingBar
            onCommand={handleVoiceCommand}
            feedback={feedback}
            title={
              t('counter.listenerTitle') ||
              'Passive Keyword Listener (Hands-Free)'
            }
            placeholder={
              t('counter.listenerPlaceholder') ||
              'Say e.g. "hair color do packet" or "customer 2, paint brush 20 wala"'
            }
          />
        </section>

        {/* Customer Cards Grid */}
        <section className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {counterState.slots.map((slot) => {
            const isActive = slot.index === counterState.activeSlotIndex;
            const slotTotal = roundHalfAwayFromZero(
              sumMoney(slot.items.map((li) => li.total))
            );
            const isSettling = settlingSlot === slot.index;

            return (
              <div
                key={slot.id}
                onClick={() =>
                  commitState(
                    (prev) => ({ ...prev, activeSlotIndex: slot.index }),
                    false
                  )
                }
                className={`rounded-2xl border transition-all cursor-pointer flex flex-col justify-between bg-white dark:bg-slate-900 shadow-xs ${
                  isActive
                    ? 'border-[#14532D] dark:border-emerald-500 ring-2 ring-emerald-500/20'
                    : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                {/* Card Header */}
                <div
                  className={`px-4 py-3 rounded-t-2xl border-b flex items-center justify-between ${
                    isActive
                      ? 'bg-emerald-50/80 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/60'
                      : 'bg-slate-50/70 dark:bg-slate-800/40 border-slate-100 dark:border-slate-800'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span
                      className={`w-6 h-6 rounded-full text-xs font-bold flex items-center justify-center ${
                        isActive
                          ? 'bg-[#14532D] text-white'
                          : 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      {slot.index}
                    </span>
                    <div>
                      <div className="text-sm font-bold flex items-center gap-1.5">
                        <span>{slot.label}</span>
                        {isActive && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-emerald-700 text-white font-semibold">
                            {t('counter.activeBadge') || 'LISTENING'}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {slot.items.length}{' '}
                        {slot.items.length === 1 ? 'item' : 'items'}
                      </div>
                    </div>
                  </div>

                  <div className="text-right">
                    <div className="text-sm font-bold text-[#14532D] dark:text-emerald-400 tabular-nums">
                      {formatCurrency(slotTotal)}
                    </div>
                  </div>
                </div>

                {/* Items List */}
                <div className="p-3 space-y-2 flex-1 min-h-[140px] max-h-[300px] overflow-y-auto">
                  {slot.items.length === 0 ? (
                    <div className="h-full min-h-[110px] flex flex-col items-center justify-center text-center text-xs text-slate-400 dark:text-slate-500 px-3">
                      <CheckCircle2 className="w-5 h-5 mb-1 opacity-40" />
                      <p>
                        {isActive
                          ? t('counter.emptyActive') ||
                            'Speak an item to add to this customer'
                          : t('counter.emptyIdle') ||
                            'Tap to select or say "Customer ' +
                              slot.index +
                              '"'}
                      </p>
                    </div>
                  ) : (
                    slot.items.map((li) => (
                      <div
                        key={li.id}
                        onClick={(e) => e.stopPropagation()}
                        className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-100 dark:border-slate-700/70 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-semibold truncate">
                            {li.name}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                            <span>
                              {formatQuantity(li.quantity)} {li.unit} ×{' '}
                              {formatCurrency(li.unitPrice)}
                            </span>
                            {li.matchReason && (
                              <span className="text-[10px] text-emerald-700 dark:text-emerald-400 truncate">
                                · {li.matchReason}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              commitState((prev) =>
                                updateSlotItemQuantity(
                                  prev,
                                  slot.index,
                                  li.id,
                                  -1
                                )
                              )
                            }
                            className="w-6 h-6 rounded-md bg-white dark:bg-slate-700 border border-slate-200 dark:border-slate-600 flex items-center justify-center hover:bg-slate-100 dark:hover:bg-slate-600"
                            aria-label="Decrease quantity"
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <span className="text-xs font-bold w-6 text-center tabular-nums">
                            {li.quantity}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              commitState((prev) =>
                                updateSlotItemQuantity(
                                  prev,
                                  slot.index,
                                  li.id,
                                  1
                                )
                              )
                            }
                            className="w-6 h-6 rounded-md bg-white dark:bg-slate-700 border border-slate-200 dark:border-slate-600 flex items-center justify-center hover:bg-slate-100 dark:hover:bg-slate-600"
                            aria-label="Increase quantity"
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              commitState((prev) =>
                                removeSlotItem(prev, slot.index, li.id)
                              )
                            }
                            className="w-6 h-6 rounded-md text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/50 flex items-center justify-center ml-0.5"
                            aria-label="Remove item"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>

                {/* Card Footer: Billing & 1-Tap Settle Actions */}
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="p-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-1.5"
                >
                  <button
                    type="button"
                    disabled={slot.items.length === 0 || isSettling}
                    onClick={() => setBillingSlot(slot)}
                    className="flex-1 min-w-[100px] px-3 py-2 rounded-xl bg-[#14532D] hover:bg-emerald-800 disabled:opacity-40 text-white text-xs font-bold flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <Receipt className="w-3.5 h-3.5" />
                    <span>{t('counter.billNow') || 'Bill Now'}</span>
                  </button>

                  <button
                    type="button"
                    disabled={slot.items.length === 0 || isSettling}
                    onClick={() => void handleQuickSettle(slot, 'cash')}
                    className="px-2.5 py-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 disabled:opacity-40 text-xs font-semibold flex items-center gap-1"
                    title="Instant Cash Checkout"
                  >
                    <Banknote className="w-3.5 h-3.5" />
                    <span>{t('counter.cash') || 'Cash'}</span>
                  </button>

                  <button
                    type="button"
                    disabled={slot.items.length === 0 || isSettling}
                    onClick={() => void handleQuickSettle(slot, 'upi')}
                    className="px-2.5 py-2 rounded-xl bg-blue-50 dark:bg-blue-950/50 hover:bg-blue-100 dark:hover:bg-blue-900/60 border border-blue-200 dark:border-blue-800 text-blue-800 dark:text-blue-200 disabled:opacity-40 text-xs font-semibold flex items-center gap-1"
                    title="Instant UPI Checkout"
                  >
                    <QrCode className="w-3.5 h-3.5" />
                    <span>{t('counter.upi') || 'UPI'}</span>
                  </button>

                  {slot.items.length > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        commitState((prev) =>
                          clearCustomerSlot(prev, slot.index)
                        )
                      }
                      className="p-2 rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                      title={t('counter.clear') || 'Clear'}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </section>
      </main>

      {/* Pre-loaded BillingModal */}
      <BillingModal
        isOpen={Boolean(billingSlot)}
        onClose={() => setBillingSlot(null)}
        initialItems={billingInitialItems}
        customerLabel={billingSlot?.label}
        onBillCompleted={(billedItems) => {
          if (billingSlot) {
            const billedKeys = new Set(
              billedItems.map((item) => `${item.itemId}|${item.unit}`)
            );
            commitState(
              (prev) =>
                removeBilledItemsFromSlot(prev, billingSlot.index, billedKeys),
              false
            );
          }
          setBillingSlot(null);
        }}
      />
    </div>
  );
}
