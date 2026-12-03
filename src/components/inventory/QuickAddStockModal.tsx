'use client';

import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Zap,
  X,
  Search,
  Plus,
  ChevronDown,
  ChevronUp,
  Package,
  Calendar,
  Layers,
  IndianRupee,
  CheckCircle,
  AlertCircle,
} from 'lucide-react';
import { InventoryItem, Store, User } from '@/lib/types';
import { useLanguage } from '@/context/LanguageContext';
import { useToast } from '@/context/ToastContext';
import { GrnService } from '@/lib/grn-service';
import { triggerHaptic } from '@/lib/utils';
import { UNIT_OPTIONS, normalizeUnitSafe } from '@/lib/categories';
import { VoiceMicButton } from '@/components/voice/VoiceMicButton';
import {
  VoiceBillingBar,
  type VoiceBillingFeedback,
} from '@/components/voice/VoiceBillingBar';
import { getSpeechLang } from '@/lib/voice/languages';
import { parseSpokenQuantity } from '@/lib/voice/spoken-quantity';
import {
  parseVoiceBillingCommand,
  splitVoiceBillingCommands,
  matchVoiceCommandToStock,
} from '@/lib/voice/billing-command';
import {
  getLearnedVoiceAliases,
  saveLearnedVoiceAlias,
} from '@/lib/voice/voice-aliases';
import {
  applyStockDelta,
  clampQuantity,
  formatQuantity,
  normalizeQuantity,
} from '@/lib/quantity';

interface QuickAddStockModalProps {
  isOpen: boolean;
  onClose: () => void;
  items: InventoryItem[];
  store: Store;
  currentUser?: User | null;
  onUpdateItem: (item: InventoryItem) => Promise<InventoryItem>;
  onAddItem: (item: Omit<InventoryItem, 'id'>) => Promise<InventoryItem>;
}

export function QuickAddStockModal({
  isOpen,
  onClose,
  items,
  store,
  currentUser,
  onUpdateItem,
  onAddItem,
}: QuickAddStockModalProps) {
  const { t, formatCurrency, language } = useLanguage();
  const toast = useToast();

  // Search / Selection state
  const [searchQuery, setSearchQuery] = useState('');
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [selectedItem, setSelectedItem] = useState<InventoryItem | null>(null);
  const [isCreatingNew, setIsCreatingNew] = useState(false);

  // Essential fields
  // Kept as a string so decimal typing ("1.", "0.5") is not destroyed by a
  // numeric round-trip on every keystroke.
  const [quantity, setQuantity] = useState<string>('10');
  const [costPrice, setCostPrice] = useState<string>('');

  // Advanced fields (progressive disclosure)
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [sellingPrice, setSellingPrice] = useState<string>('');
  const [expiryDate, setExpiryDate] = useState<string>('');
  const [batchNumber, setBatchNumber] = useState<string>('');
  const [unit, setUnit] = useState<string>('pcs');
  const [notes, setNotes] = useState<string>('');

  // Voice input state (the mic button owns listening; the form only receives
  // transcripts the shopkeeper explicitly accepted)
  const [voiceNote, setVoiceNote] = useState<string>('');
  const [voiceFeedback, setVoiceFeedback] = useState<VoiceBillingFeedback | null>(null);

  // Submission state
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const submittingRef = useRef(false);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);

  // Filter items based on query
  const filteredProducts = useMemo(() => {
    if (!searchQuery.trim()) return items.slice(0, 8);
    const q = searchQuery.toLowerCase().trim();
    return items.filter(
      (it) =>
        it.name.toLowerCase().includes(q) ||
        it.barcode?.toLowerCase().includes(q) ||
        it.category?.toLowerCase().includes(q)
    ).slice(0, 10);
  }, [items, searchQuery]);

  // Reset modal state on open/close
  useEffect(() => {
    if (isOpen) {
      setSearchQuery('');
      setSelectedItem(null);
      setIsCreatingNew(false);
      setQuantity('10');
      setCostPrice('');
      setSellingPrice('');
      setExpiryDate('');
      setBatchNumber('');
      setUnit('pcs');
      setNotes('');
      setShowAdvanced(false);
      setErrorMsg(null);
      setIsSubmitting(false);
      setVoiceNote('');
      setVoiceFeedback(null);
      submittingRef.current = false;

      // Focus search input on open
      setTimeout(() => {
        searchInputRef.current?.focus();
      }, 100);
    }
  }, [isOpen]);

  // When product is selected from dropdown
  const handleSelectProduct = (item: InventoryItem) => {
    triggerHaptic(15);
    setSelectedItem(item);
    setIsCreatingNew(false);
    setSearchQuery(item.name);
    setIsDropdownOpen(false);
    setVoiceNote('');
    setCostPrice(item.cost_price ? String(item.cost_price) : '');
    setSellingPrice(item.selling_price ? String(item.selling_price) : '');
    setUnit(normalizeUnitSafe(item.unit));
    setBatchNumber(item.batch_number || '');
    setExpiryDate(item.expiry_date || '');
  };

  // Start creating new product from query
  const handleStartCreateNew = () => {
    triggerHaptic(15);
    setSelectedItem(null);
    setIsCreatingNew(true);
    setIsDropdownOpen(false);
    setCostPrice('');
    setSellingPrice('');
    setUnit('pcs');
    setBatchNumber('');
    setExpiryDate('');
    setShowAdvanced(true); // Open advanced details so user can set category / selling price
  };

  // Handle Quick Quantity Presets
  const handlePresetQty = (delta: number) => {
    triggerHaptic(10);
    setQuantity((prev) => String(clampQuantity((parseFloat(prev) || 0) + delta)));
  };

  // Voice Quick Stock-In Handler
  const handleVoiceStockCommand = async (transcript: string) => {
    if (submittingRef.current) return;
    setErrorMsg(null);

    const learnedAliases = getLearnedVoiceAliases(store.id);
    const segments = splitVoiceBillingCommands(transcript);
    const commandSegments = segments.length > 0 ? segments : [transcript];

    if (commandSegments.length === 1) {
      const command = parseVoiceBillingCommand(commandSegments[0]);
      if (!command) {
        setVoiceFeedback({
          type: 'error',
          message:
            t('voice.billingCommandNotUnderstood') ||
            'Could not understand that command. Try saying e.g. "3 lit milk" or "2 kg atta".',
          transcript,
        });
        return;
      }

      const resolution = matchVoiceCommandToStock(command, items, [], {
        includeOutOfStock: true,
        learnedAliases,
      });

      if (!resolution.bestMatch) {
        setSelectedItem(null);
        setSearchQuery(command.productQuery);
        setQuantity(String(command.quantity));
        if (command.unit) {
          setUnit(normalizeUnitSafe(command.unit));
        }
        setVoiceFeedback({
          type: 'warning',
          message:
            t('voice.stockNoMatch', { query: command.productQuery }) ||
            `No stock item matched "${command.productQuery}". You can create a new product below.`,
          transcript,
        });
        return;
      }

      const best = resolution.bestMatch;

      if (best.needsQuantityInput) {
        handleSelectProduct(best.item);
        setQuantity('');
        setVoiceFeedback({
          type: 'warning',
          message:
            t('voice.stockAskQuantity', {
              item: best.item.name,
              current: `${formatQuantity(best.item.current_stock)} ${best.unit}`,
            }) ||
            `Selected ${best.item.name} (Current stock: ${formatQuantity(best.item.current_stock)} ${best.unit}). Please enter quantity to add.`,
          transcript,
        });
        return;
      }

      const qtyToAdd = normalizeQuantity(best.quantity);
      if (!Number.isFinite(qtyToAdd) || qtyToAdd <= 0) {
        setVoiceFeedback({
          type: 'error',
          message: t('voice.quantityNotUnderstood'),
          transcript,
        });
        return;
      }

      setIsSubmitting(true);
      submittingRef.current = true;
      try {
        triggerHaptic(20);
        const newStock = applyStockDelta(best.item.current_stock, qtyToAdd);
        const updatedItem: InventoryItem = {
          ...best.item,
          current_stock: newStock,
          updated_at: new Date().toISOString(),
        };

        const saved = await onUpdateItem(updatedItem);

        await GrnService.recordManualStockMovement(
          store.id,
          best.item.id,
          qtyToAdd,
          `Voice Stock In: +${formatQuantity(qtyToAdd)} ${best.unit} for ${best.item.name}`,
          currentUser?.id
        );

        setSelectedItem(saved);
        setIsCreatingNew(false);
        setSearchQuery(saved.name);
        setIsDropdownOpen(false);
        setUnit(normalizeUnitSafe(saved.unit));
        setQuantity(String(qtyToAdd));
        setCostPrice(saved.cost_price ? String(saved.cost_price) : '');
        setSellingPrice(saved.selling_price ? String(saved.selling_price) : '');

        toast.success({
          messageKey: 'messages.stockUpdated',
          params: { name: best.item.name, quantity: formatQuantity(qtyToAdd) },
        });

        const expiryNote = best.isExpired
          ? ` • ${t('voice.stockExpiredNote', { date: best.item.expiry_date || '' }) || `Expired (${best.item.expiry_date || 'N/A'})`}`
          : best.daysUntilExpiry !== null && best.daysUntilExpiry > 0 && best.daysUntilExpiry < 7
          ? ` • ${t('voice.expiringSoonNote', { days: String(best.daysUntilExpiry) }) || `Expiring in ${best.daysUntilExpiry}d`}`
          : '';

        setVoiceFeedback({
          type: 'added',
          message:
            (t('voice.stockAdded', {
              item: best.item.name,
              qty: formatQuantity(qtyToAdd),
              unit: best.unit,
              total: formatQuantity(newStock),
            }) ||
              `Added +${formatQuantity(qtyToAdd)} ${best.unit} to ${best.item.name} (Stock: ${formatQuantity(newStock)})`) +
            expiryNote,
          transcript,
          alternatives: resolution.alternatives.map((alt) => ({
            id: alt.item.id,
            label: `${alt.item.name} (+${formatQuantity(alt.quantity)} ${alt.unit})`,
            onSelect: () => {
              saveLearnedVoiceAlias(store.id, command.productQuery, alt.item.id);
              handleSelectProduct(alt.item);
              setQuantity(String(alt.quantity));
              setUnit(normalizeUnitSafe(alt.unit));
            },
          })),
        });
      } catch (err: unknown) {
        console.error('Voice stock-in failed:', err);
        setVoiceFeedback({
          type: 'error',
          message:
            err instanceof Error
              ? err.message
              : 'Failed to update stock. Please try again.',
          transcript,
        });
      } finally {
        submittingRef.current = false;
        setIsSubmitting(false);
      }
      return;
    }

    // Multi-item voice stock-in
    setIsSubmitting(true);
    submittingRef.current = true;
    try {
      const workingItems = new Map(items.map((it) => [it.id, it]));
      const addedSummaries: string[] = [];
      const issueMessages: string[] = [];
      let lastSaved: InventoryItem | null = null;

      for (const segment of commandSegments) {
        const command = parseVoiceBillingCommand(segment);
        if (!command) {
          issueMessages.push(
            t('voice.billingCommandNotUnderstood') || `Could not understand "${segment}".`
          );
          continue;
        }

        const resolution = matchVoiceCommandToStock(
          command,
          Array.from(workingItems.values()),
          [],
          {
            includeOutOfStock: true,
            learnedAliases,
          }
        );

        if (!resolution.bestMatch) {
          issueMessages.push(
            t('voice.stockNoMatch', { query: command.productQuery }) ||
              `No stock item matched "${command.productQuery}".`
          );
          continue;
        }

        const best = resolution.bestMatch;
        if (best.needsQuantityInput) {
          issueMessages.push(
            t('voice.stockAskQuantity', {
              item: best.item.name,
              current: `${formatQuantity(best.item.current_stock)} ${best.unit}`,
            }) || `Quantity needed for ${best.item.name}.`
          );
          continue;
        }

        const qtyToAdd = normalizeQuantity(best.quantity);
        if (!Number.isFinite(qtyToAdd) || qtyToAdd <= 0) {
          issueMessages.push(t('voice.quantityNotUnderstood'));
          continue;
        }

        const currentItem = workingItems.get(best.item.id) || best.item;
        const newStock = applyStockDelta(currentItem.current_stock, qtyToAdd);
        const saved = await onUpdateItem({
          ...currentItem,
          current_stock: newStock,
          updated_at: new Date().toISOString(),
        });
        workingItems.set(saved.id, saved);
        lastSaved = saved;

        await GrnService.recordManualStockMovement(
          store.id,
          currentItem.id,
          qtyToAdd,
          `Voice Stock In: +${formatQuantity(qtyToAdd)} ${best.unit} for ${currentItem.name}`,
          currentUser?.id
        );

        addedSummaries.push(
          `${currentItem.name} (+${formatQuantity(qtyToAdd)} ${best.unit})`
        );
      }

      if (addedSummaries.length > 0) {
        triggerHaptic(20);
        if (lastSaved) {
          setSelectedItem(lastSaved);
          setIsCreatingNew(false);
          setSearchQuery(lastSaved.name);
          setIsDropdownOpen(false);
        }
        toast.success({
          messageKey: 'messages.stockUpdated',
          params: {
            name: addedSummaries.join(', '),
            quantity: String(addedSummaries.length),
          },
        });
        const baseSummary =
          t('voice.multiAddedSummary', {
            count: String(addedSummaries.length),
            items: addedSummaries.join(', '),
          }) || `Added ${addedSummaries.length} items: ${addedSummaries.join(', ')}`;
        const issueSuffix =
          issueMessages.length > 0 ? ` • ${issueMessages.join(' ')}` : '';
        setVoiceFeedback({
          type: issueMessages.length > 0 ? 'warning' : 'added',
          message: `${baseSummary}${issueSuffix}`,
          transcript,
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
    } catch (err: unknown) {
      console.error('Multi-item voice stock-in failed:', err);
      setVoiceFeedback({
        type: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'Failed to update stock. Please try again.',
        transcript,
      });
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  // Submit Handler
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (submittingRef.current) return;

    const productName = searchQuery.trim();
    if (!productName) {
      setErrorMsg('Please select or enter a product name.');
      return;
    }

    const quantityValue = normalizeQuantity(quantity);
    if (!Number.isFinite(quantityValue) || quantityValue <= 0) {
      setErrorMsg('Quantity to add must be a positive number (up to 2 decimals).');
      return;
    }

    const parsedCost = costPrice !== '' ? parseFloat(costPrice) : 0;
    if (isNaN(parsedCost) || parsedCost < 0) {
      setErrorMsg('Cost price must be a valid non-negative number.');
      return;
    }

    const parsedSelling = sellingPrice !== '' ? parseFloat(sellingPrice) : (selectedItem?.selling_price || parsedCost * 1.2);
    if (isNaN(parsedSelling) || parsedSelling < 0) {
      setErrorMsg('Selling price must be a valid non-negative number.');
      return;
    }

    setIsSubmitting(true);
    submittingRef.current = true;
    try {
      triggerHaptic(20);
      let targetItemId = '';
      let targetItemName = '';

      if (selectedItem) {
        // Updating existing inventory item
        targetItemId = selectedItem.id;
        targetItemName = selectedItem.name;
        const newStock = applyStockDelta(selectedItem.current_stock, quantityValue);

        const updatedItem: InventoryItem = {
          ...selectedItem,
          current_stock: newStock,
          cost_price: parsedCost > 0 ? parsedCost : selectedItem.cost_price,
          selling_price: parsedSelling > 0 ? parsedSelling : selectedItem.selling_price,
          unit: unit || selectedItem.unit,
          batch_number: batchNumber.trim() || selectedItem.batch_number,
          expiry_date: expiryDate || selectedItem.expiry_date,
          updated_at: new Date().toISOString(),
        };

        await onUpdateItem(updatedItem);
      } else {
        // Creating new inventory item
        const newItemPayload: Omit<InventoryItem, 'id'> = {
          store_id: store.id,
          name: productName,
          category: 'General',
          current_stock: quantityValue,
          min_stock_threshold: 5,
          unit: unit || 'pcs',
          cost_price: parsedCost,
          selling_price: parsedSelling,
          expiry_date: expiryDate.trim() || '',
          batch_number: batchNumber.trim() || undefined,
        };

        const createdItem = await onAddItem(newItemPayload);
        targetItemId = createdItem.id;
        targetItemName = createdItem.name;
      }

      // Record traceable stock movement
      await GrnService.recordManualStockMovement(
        store.id,
        targetItemId,
        quantityValue,
        notes.trim() ||
          `Quick Stock In: +${formatQuantity(quantityValue)} ${unit} for ${targetItemName}`,
        currentUser?.id
      );

      toast.success({
        messageKey: 'messages.stockUpdated',
        params: { name: targetItemName, quantity: formatQuantity(quantityValue) },
      });

      onClose();
    } catch (err: any) {
      console.error('Failed to quick add stock:', err);
      setErrorMsg(err.message || 'Failed to update stock. Please try again.');
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
      <div className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Modal Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50/50 dark:bg-slate-800/40">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-emerald-100 dark:bg-emerald-950/60 border border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 flex items-center justify-center font-bold">
              <Zap className="w-4 h-4 fill-emerald-600 dark:fill-emerald-400 stroke-none" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                <span>Quick Add Stock</span>
                <span className="text-[10px] font-mono font-medium px-1.5 py-0.2 rounded bg-emerald-50 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                  Instant Stock-In
                </span>
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Increment inventory and record verified stock movements instantly
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Modal Body */}
        <form onSubmit={handleSubmit} className="p-5 space-y-4 overflow-y-auto flex-1">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 text-xs text-rose-800 dark:text-rose-200 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* ─── Voice Quick Stock-In ─────────────────────────────────────── */}
          <VoiceBillingBar
            onCommand={handleVoiceStockCommand}
            feedback={voiceFeedback}
            disabled={isSubmitting}
            title={t('voice.stockTitle') || 'Voice Quick Stock-In'}
            placeholder={
              t('voice.stockPlaceholder') ||
              'e.g. "3 lit milk", "3 lit dudh", "5 kg atta"'
            }
          />

          {/* ─── 1. Essential Field: Product Selection ────────────────────── */}
          <div className="space-y-1 relative" ref={dropdownRef}>
            <label className="block text-xs font-semibold text-slate-800 dark:text-slate-200">
              Product *
            </label>
            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                <Search className="w-4 h-4" />
              </div>
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  const val = e.target.value;
                  setSearchQuery(val);
                  setVoiceNote('');
                  setIsDropdownOpen(true);
                  if (selectedItem && val !== selectedItem.name) {
                    setSelectedItem(null);
                  }
                }}
                onFocus={() => setIsDropdownOpen(true)}
                placeholder="Search product name or barcode..."
                className="w-full h-10 pl-9 pr-16 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white font-medium focus:border-emerald-600 dark:focus:border-emerald-500 outline-none transition-colors"
                required
              />
              {selectedItem && (
                <div className="pointer-events-none absolute inset-y-0 right-10 flex items-center text-emerald-600">
                  <CheckCircle className="w-4 h-4" />
                </div>
              )}
              {/* Optional voice assist: fills this editable field after the
                  shopkeeper reviews and accepts the transcript. */}
              <div className="absolute inset-y-0 right-1.5 flex items-center">
                <VoiceMicButton
                  lang={getSpeechLang(language)}
                  label="Product name or search"
                  onApply={(text) => {
                    triggerHaptic(15);
                    setSearchQuery(text);
                    setVoiceNote(text);
                    setIsDropdownOpen(true);
                  }}
                />
              </div>
            </div>

            {voiceNote && (
              <p className="text-[10px] text-emerald-700 dark:text-emerald-400">
                {t('voice.voiceFilled')} — {t('voice.editBeforeSaving')}
              </p>
            )}

            {/* Selected item status pill */}
            {selectedItem && (
              <div className="mt-1.5 p-2 rounded-lg bg-emerald-50/60 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 flex items-center justify-between text-xs">
                <div className="flex items-center gap-2">
                  <Package className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                  <span className="font-semibold text-emerald-950 dark:text-emerald-200">
                    {selectedItem.name}
                  </span>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    ({selectedItem.category})
                  </span>
                </div>
                <div className="text-right font-mono text-[11px] text-slate-600 dark:text-slate-300">
                  Current: <strong className="text-emerald-800 dark:text-emerald-300">{formatQuantity(selectedItem.current_stock)} {selectedItem.unit}</strong>
                </div>
              </div>
            )}

            {/* Dropdown Suggestions */}
            {isDropdownOpen && (
              <div className="absolute z-20 top-full left-0 right-0 mt-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-xl max-h-56 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-700">
                {filteredProducts.map((it) => (
                  <button
                    key={it.id}
                    type="button"
                    onClick={() => handleSelectProduct(it)}
                    className="w-full px-3 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-700/60 flex items-center justify-between transition-colors"
                  >
                    <div className="min-w-0 pr-2">
                      <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                        {it.name}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                        {it.barcode ? `Barcode: ${it.barcode} · ` : ''}MRP: ₹{it.selling_price}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <span className="text-xs font-mono font-bold text-slate-800 dark:text-slate-200">
                        {formatQuantity(it.current_stock)} {it.unit}
                      </span>
                      <div className="text-[10px] text-slate-400 uppercase">in stock</div>
                    </div>
                  </button>
                ))}

                {searchQuery.trim() && !filteredProducts.some(it => it.name.toLowerCase() === searchQuery.toLowerCase()) && (
                  <button
                    type="button"
                    onClick={handleStartCreateNew}
                    className="w-full px-3 py-2.5 text-left bg-emerald-50/50 dark:bg-emerald-950/40 hover:bg-emerald-50 dark:hover:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300 flex items-center gap-2 text-xs font-semibold"
                  >
                    <Plus className="w-4 h-4 stroke-[2.5px]" />
                    <span>Create new product: &ldquo;{searchQuery.trim()}&rdquo;</span>
                  </button>
                )}
              </div>
            )}
          </div>

          {/* ─── 2. Essential Field: Quantity to Add ───────────────────────── */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Quantity to Add *
              </label>
              {selectedItem && (
                <span className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                  New Total: <strong className="text-slate-900 dark:text-white">{formatQuantity(applyStockDelta(selectedItem.current_stock, normalizeQuantity(quantity)))} {selectedItem.unit}</strong>
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <input
                  type="number"
                  min="0.01"
                  step="0.01"
                  inputMode="decimal"
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                  className="w-full h-10 pl-3 pr-11 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-bold font-mono text-slate-900 dark:text-white focus:border-emerald-600 outline-none"
                  required
                />
                <div className="absolute inset-y-0 right-1.5 flex items-center">
                  <VoiceMicButton
                    lang={getSpeechLang(language)}
                    label="Quantity to add"
                    mode="quantity"
                    onApply={(text) => {
                      const parsed = parseSpokenQuantity(text);
                      if (!parsed || parsed.quantity <= 0) {
                        setErrorMsg(t('voice.quantityNotUnderstood'));
                        return;
                      }
                      triggerHaptic(15);
                      setQuantity(String(clampQuantity(parsed.quantity)));
                      if (parsed.unit) {
                        setUnit(parsed.unit);
                      }
                    }}
                  />
                </div>
              </div>

              {/* Quick Preset Buttons */}
              <div className="flex items-center gap-1">
                {[5, 10, 25, 50].map((step) => (
                  <button
                    key={step}
                    type="button"
                    onClick={() => handlePresetQty(step)}
                    className="h-10 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-emerald-50 dark:hover:bg-emerald-950 hover:border-emerald-300 text-xs font-mono font-semibold text-slate-700 dark:text-slate-300 transition-colors"
                  >
                    +{step}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* ─── 3. Essential Field: Purchase Price (Cost Price) ──────────── */}
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Purchase Price (₹ Cost / Unit)
              </label>
              <span className="text-[11px] text-slate-400">Where applicable</span>
            </div>
            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400 font-mono">
                ₹
              </div>
              <input
                type="number"
                min="0"
                step="0.01"
                value={costPrice}
                onChange={(e) => setCostPrice(e.target.value)}
                placeholder="e.g. 42.50"
                className="w-full h-10 pl-8 pr-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono font-medium text-slate-900 dark:text-white focus:border-emerald-600 outline-none"
              />
            </div>
          </div>

          {/* ─── 4. Collapsible Advanced Details (Progressive Disclosure) ──── */}
          <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setShowAdvanced((prev) => !prev)}
              className="flex items-center justify-between w-full py-1 text-xs font-semibold text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
            >
              <span>Advanced Details (Selling price, Expiry, Batch, Notes)</span>
              {showAdvanced ? (
                <ChevronUp className="w-4 h-4 text-slate-400" />
              ) : (
                <ChevronDown className="w-4 h-4 text-slate-400" />
              )}
            </button>

            {showAdvanced && (
              <div className="mt-3 space-y-3 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 text-xs">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Selling Price (₹ MRP)
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={sellingPrice}
                      onChange={(e) => setSellingPrice(e.target.value)}
                      placeholder="e.g. 50.00"
                      className="w-full h-9 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono text-slate-900 dark:text-white outline-none focus:border-emerald-600"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Unit
                    </label>
                    <select
                      value={unit}
                      onChange={(e) => setUnit(e.target.value)}
                      className="w-full h-9 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white outline-none focus:border-emerald-600"
                    >
                      {UNIT_OPTIONS.map((u) => (
                        <option key={u} value={u}>
                          {u}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Expiry Date
                    </label>
                    <input
                      type="date"
                      value={expiryDate}
                      onChange={(e) => setExpiryDate(e.target.value)}
                      className="w-full h-9 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono text-slate-900 dark:text-white outline-none focus:border-emerald-600"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Batch Number
                    </label>
                    <input
                      type="text"
                      value={batchNumber}
                      onChange={(e) => setBatchNumber(e.target.value)}
                      placeholder="e.g. B-2026-X"
                      className="w-full h-9 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono text-slate-900 dark:text-white outline-none focus:border-emerald-600"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Movement Notes / Distributor Reference
                  </label>
                  <input
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="e.g. Delivered by Local Wholesale Vendor"
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white outline-none focus:border-emerald-600"
                  />
                </div>
              </div>
            )}
          </div>

          {/* Modal Actions */}
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="h-9 px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
            >
              Cancel
            </button>

            <button
              type="submit"
              disabled={isSubmitting}
              className="h-9 px-5 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-700 text-white font-semibold text-xs flex items-center gap-1.5 shadow-2xs active:scale-[0.98] transition-all"
            >
              <Zap className="w-3.5 h-3.5 fill-white" />
              <span>{isSubmitting ? 'Recording...' : `Add +${formatQuantity(quantity)} to Stock`}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}