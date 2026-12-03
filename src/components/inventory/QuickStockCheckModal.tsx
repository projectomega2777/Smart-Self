'use client';

import React, { useState, useMemo, useEffect } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import {
  X,
  PackageSearch,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Receipt,
  Package,
} from 'lucide-react';
import { useInventory } from '@/context/InventoryContext';
import { useLanguage } from '@/context/LanguageContext';
import { useAuth } from '@/context/AuthContext';
import { formatQuantity } from '@/lib/quantity';
import { triggerHaptic } from '@/lib/utils';
import {
  VoiceBillingBar,
  type VoiceBillingFeedback,
} from '@/components/voice/VoiceBillingBar';
import {
  parseVoiceBillingCommand,
  matchVoiceCommandToStock,
  type BillingStockMatch,
  type ParsedBillingCommand,
} from '@/lib/voice/billing-command';
import { getLearnedVoiceAliases } from '@/lib/voice/voice-aliases';

interface QuickStockCheckModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function QuickStockCheckModal({
  isOpen,
  onClose,
}: QuickStockCheckModalProps) {
  const { items } = useInventory();
  const { t, formatCurrency } = useLanguage();
  const { currentStore } = useAuth();
  const router = useRouter();
  const pathname = usePathname();

  const [demandQuery, setDemandQuery] = useState('');
  const [feedback, setFeedback] = useState<VoiceBillingFeedback | null>(null);

  useEffect(() => {
    if (isOpen) {
      setDemandQuery('');
      setFeedback(null);
    }
  }, [isOpen]);

  const runStockDemandSearch = (
    demandText: string
  ): {
    command: ParsedBillingCommand | null;
    matches: BillingStockMatch[];
  } => {
    const command = parseVoiceBillingCommand(demandText);
    if (!command) {
      return { command: null, matches: [] };
    }

    const learnedAliases = getLearnedVoiceAliases(currentStore.id);
    const resolution = matchVoiceCommandToStock(command, items, [], {
      includeOutOfStock: true,
      maxAlternatives: 10,
      learnedAliases,
    });

    const allMatches = [
      ...(resolution.bestMatch ? [resolution.bestMatch] : []),
      ...resolution.alternatives,
    ].map((m) => ({
      ...m,
      hasEnoughStock:
        m.availableInUnit > 0 && m.quantity <= m.availableInUnit + 1e-6,
    }));

    return {
      command,
      matches: allMatches,
    };
  };

  const result = useMemo(() => {
    if (!demandQuery.trim()) return null;
    return runStockDemandSearch(demandQuery);
  }, [demandQuery, items, currentStore.id]);

  const handleDemandCommand = (transcript: string) => {
    triggerHaptic(15);
    setDemandQuery(transcript);
    const res = runStockDemandSearch(transcript);

    if (!res.command) {
      setFeedback({
        type: 'error',
        message:
          t('voice.billingCommandNotUnderstood') ||
          `Could not understand "${transcript}". Try saying e.g. "1 lit milk" or "5 kg atta".`,
        transcript,
      });
      return;
    }

    if (res.matches.length === 0) {
      setFeedback({
        type: 'error',
        message:
          t('voice.stockCheckNoMatch', { query: res.command.productQuery }) ||
          `No product found in stock for "${res.command.productQuery}".`,
        transcript,
      });
      return;
    }

    const top = res.matches[0];
    if (top.hasEnoughStock) {
      setFeedback({
        type: 'added',
        message:
          t('voice.stockCheckAvailable', {
            item: top.item.name,
            qty: formatQuantity(top.quantity),
            unit: top.unit,
          }) ||
          `Available: ${top.item.name} — Need ${formatQuantity(top.quantity)} ${top.unit}`,
        transcript,
      });
    } else if (top.availableInUnit > 0) {
      setFeedback({
        type: 'warning',
        message:
          t('voice.stockCheckPartial', {
            item: top.item.name,
            available: `${formatQuantity(top.availableInUnit)} ${top.unit}`,
            requested: `${formatQuantity(top.quantity)} ${top.unit}`,
          }) ||
          `Partial stock for ${top.item.name}: ${formatQuantity(top.availableInUnit)} ${top.unit} available (need ${formatQuantity(top.quantity)} ${top.unit})`,
        transcript,
      });
    } else {
      setFeedback({
        type: 'error',
        message:
          t('voice.stockCheckOutOfStock', { item: top.item.name }) ||
          `Out of stock: ${top.item.name} (0 available)`,
        transcript,
      });
    }
  };

  const handleOpenBilling = () => {
    triggerHaptic(15);
    onClose();
    if (pathname === '/') {
      window.dispatchEvent(new CustomEvent('kirana-open-billing'));
    } else {
      router.push('/?bill=1');
    }
  };

  const handleOpenInventory = () => {
    triggerHaptic(15);
    onClose();
    router.push('/inventory');
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 bg-slate-900/55 backdrop-blur-2xs z-50 flex items-center justify-center p-3 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50/80 dark:bg-slate-800/60">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#14532D] text-white flex items-center justify-center shadow-2xs">
              <PackageSearch className="w-4 h-4 stroke-[1.75px]" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-[#1E293B] dark:text-white flex items-center gap-1.5">
                <span>{t('voice.stockCheckTitle') || 'Quick Stock Check'}</span>
                <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-emerald-50 text-[#14532D] dark:bg-emerald-950 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                  F2
                </span>
              </h2>
              <p className="text-[11px] text-[#64748B] dark:text-slate-400">
                {currentStore.name || 'Store'} •{' '}
                {t('voice.stockCheckSubtitle') ||
                  'Check availability & closest pack for any customer demand'}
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

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3.5">
          <VoiceBillingBar
            onCommand={handleDemandCommand}
            feedback={feedback}
            title={t('voice.stockCheckVoiceTitle') || 'Speak or Type Customer Demand'}
            placeholder={
              t('voice.stockCheckPlaceholder') ||
              'e.g. "1 lit milk", "5 kg atta", "cheeni", "maggi"'
            }
          />

          {/* Quick Demand Chips */}
          {!result && (
            <div className="space-y-1.5">
              <p className="text-[11px] font-medium text-[#64748B] dark:text-slate-400">
                {t('voice.stockCheckExamples') || 'Try quick examples:'}
              </p>
              <div className="flex flex-wrap gap-1.5">
                {['1 lit milk', '2 kg atta', '500 g sugar', 'maggi', 'oil'].map(
                  (sample) => (
                    <button
                      key={sample}
                      type="button"
                      onClick={() => handleDemandCommand(sample)}
                      className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-slate-700 dark:text-slate-300 transition-colors"
                    >
                      {sample}
                    </button>
                  )
                )}
              </div>
            </div>
          )}

          {/* Matching Results */}
          {result && result.matches.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[11px] font-medium text-[#64748B] dark:text-slate-400">
                <span>
                  {t('voice.stockCheckResults', {
                    count: String(result.matches.length),
                  }) || `${result.matches.length} matching item(s) in inventory`}
                </span>
                {result.command && (
                  <span className="font-mono text-[10px]">
                    {result.command.hasExplicitQuantity
                      ? `${formatQuantity(result.command.quantity)} ${result.command.unit || ''} `
                      : ''}
                    &ldquo;{result.command.productQuery}&rdquo;
                  </span>
                )}
              </div>

              <div className="space-y-2">
                {result.matches.map((match, idx) => {
                  const isBest = idx === 0;
                  const isOut = match.availableInUnit <= 0;
                  const isPartial = !isOut && !match.hasEnoughStock;

                  return (
                    <div
                      key={match.item.id}
                      className={`p-3 rounded-xl border transition-colors ${
                        isBest
                          ? 'bg-emerald-50/50 dark:bg-emerald-950/20 border-emerald-300 dark:border-emerald-800'
                          : 'bg-white dark:bg-slate-800/50 border-slate-200 dark:border-slate-800'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-xs font-semibold text-[#1E293B] dark:text-white truncate">
                              {match.item.name}
                            </span>
                            {isBest && (
                              <span className="px-1.5 py-0.2 rounded bg-[#14532D] text-white text-[9px] font-semibold">
                                {t('voice.stockCheckClosest') || 'Closest'}
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-[#64748B] dark:text-slate-400 mt-0.5">
                            {match.item.category} •{' '}
                            <span className="font-mono font-medium text-[#1E293B] dark:text-slate-200">
                              {formatCurrency(Number(match.item.selling_price))}
                            </span>{' '}
                            / {match.unit}
                          </p>
                        </div>

                        <div className="text-right shrink-0 flex flex-col items-end gap-1">
                          {isOut ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 text-[10px] font-semibold">
                              <XCircle className="w-3 h-3" />
                              {t('voice.outOfStockBadge') || 'Out of Stock'}
                            </span>
                          ) : isPartial ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 text-[10px] font-semibold">
                              <AlertTriangle className="w-3 h-3" />
                              {t('voice.partialStockBadge') || 'Partial'}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 text-[10px] font-semibold">
                              <CheckCircle2 className="w-3 h-3" />
                              {t('voice.inStockBadge') || 'In Stock'}
                            </span>
                          )}
                          {match.daysUntilExpiry !== null && (
                            <span
                              className={`px-1.5 py-0.2 rounded text-[9px] font-semibold ${
                                match.isExpired
                                  ? 'bg-rose-100 text-rose-700 dark:bg-rose-950/70 dark:text-rose-300'
                                  : match.daysUntilExpiry < 7
                                  ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300'
                                  : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                              }`}
                            >
                              {match.isExpired
                                ? t('voice.expiredBadge') || 'Expired'
                                : `${match.daysUntilExpiry}d left`}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="mt-2 pt-2 border-t border-slate-200/70 dark:border-slate-700/70 flex items-center justify-between text-[11px]">
                        <span className="text-slate-600 dark:text-slate-300">
                          {t('voice.stockAvailableLabel') || 'In Stock:'}{' '}
                          <strong className="font-mono text-[#1E293B] dark:text-white">
                            {formatQuantity(match.availableInUnit)} {match.unit}
                          </strong>
                        </span>
                        <span className="text-slate-600 dark:text-slate-300">
                          {t('voice.stockNeedLabel') || 'For Demand:'}{' '}
                          <strong className="font-mono text-[#14532D] dark:text-emerald-400">
                            {formatQuantity(match.quantity)} {match.unit}
                          </strong>
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="p-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/60 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={handleOpenInventory}
            className="flex-1 h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-semibold text-[#1E293B] dark:text-slate-200 flex items-center justify-center gap-1.5 transition-colors"
          >
            <Package className="w-3.5 h-3.5" />
            <span>{t('nav.inventory') || 'Inventory'}</span>
          </button>
          <button
            type="button"
            onClick={handleOpenBilling}
            className="flex-1 h-9 px-3 rounded-lg bg-[#14532D] hover:bg-[#166534] dark:bg-emerald-700 dark:hover:bg-emerald-600 text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors shadow-2xs"
          >
            <Receipt className="w-3.5 h-3.5" />
            <span>{t('dashboard.newBill') || 'New Bill'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
