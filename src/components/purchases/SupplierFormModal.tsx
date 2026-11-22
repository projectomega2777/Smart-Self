'use client';

import React, { useState, useEffect } from 'react';
import { X, Save, Loader2 } from 'lucide-react';
import { Supplier } from '@/lib/types';
import { CATEGORIES } from '@/lib/categories';
import { triggerHaptic } from '@/lib/utils';

interface SupplierFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (data: Partial<Supplier> & { name: string }) => Promise<void>;
  initialSupplier?: Supplier | null;
}

const PAYMENT_TERMS_OPTIONS = [
  'Cash on Delivery',
  'Net 7',
  'Net 15',
  'Net 30',
  'Net 45',
  'Net 60',
  'Advance Payment',
];

export function SupplierFormModal({
  isOpen,
  onClose,
  onSave,
  initialSupplier,
}: SupplierFormModalProps) {
  const [name, setName] = useState('');
  const [contactPerson, setContactPerson] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [gstNumber, setGstNumber] = useState('');
  const [categories, setCategories] = useState<string[]>([]);
  const [paymentTerms, setPaymentTerms] = useState('');
  const [notes, setNotes] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const isEditing = !!initialSupplier;

  useEffect(() => {
    if (isOpen) {
      if (initialSupplier) {
        setName(initialSupplier.name);
        setContactPerson(initialSupplier.contact_person || '');
        setPhone(initialSupplier.phone || '');
        setEmail(initialSupplier.email || '');
        setAddress(initialSupplier.address || '');
        setGstNumber(initialSupplier.gst_number || '');
        setCategories(initialSupplier.categories || []);
        setPaymentTerms(initialSupplier.payment_terms || '');
        setNotes(initialSupplier.notes || '');
        setIsActive(initialSupplier.is_active);
      } else {
        setName('');
        setContactPerson('');
        setPhone('');
        setEmail('');
        setAddress('');
        setGstNumber('');
        setCategories([]);
        setPaymentTerms('');
        setNotes('');
        setIsActive(true);
      }
      setError('');
      setSaving(false);
    }
  }, [isOpen, initialSupplier]);

  const toggleCategory = (cat: string) => {
    setCategories((prev) =>
      prev.includes(cat)
        ? prev.filter((c) => c !== cat)
        : [...prev, cat]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError('Supplier name is required');
      return;
    }

    setSaving(true);
    setError('');

    try {
      await onSave({
        ...(initialSupplier ? { id: initialSupplier.id, store_id: initialSupplier.store_id, created_at: initialSupplier.created_at } : {}),
        name: trimmedName,
        contact_person: contactPerson.trim() || undefined,
        phone: phone.trim() || undefined,
        email: email.trim() || undefined,
        address: address.trim() || undefined,
        gst_number: gstNumber.trim() || undefined,
        categories,
        payment_terms: paymentTerms || undefined,
        notes: notes.trim() || undefined,
        is_active: isActive,
      });
      onClose();
    } catch (err) {
      console.error('Failed to save supplier:', err);
      setError('Failed to save supplier. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      {/* Backdrop */}
      <div
        className="absolute inset-0 bg-slate-900/40 backdrop-blur-2xs"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Modal */}
      <div className="relative bg-white dark:bg-slate-900 rounded-xl shadow-xl border border-slate-200 dark:border-slate-800 w-full max-w-lg max-h-[90vh] overflow-y-auto">
        {/* Header */}
        <div className="sticky top-0 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-5 py-3.5 flex items-center justify-between rounded-t-xl z-10">
          <h2 className="text-sm font-bold text-[#1E293B] dark:text-white">
            {isEditing ? 'Edit Supplier' : 'Add New Supplier'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-md text-[#64748B] dark:text-slate-400 hover:text-[#1E293B] dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {error && (
            <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          {/* Name (required) */}
          <div>
            <label className="block text-xs font-medium text-[#1E293B] dark:text-slate-200 mb-1">
              Supplier Name <span className="text-red-500">*</span>
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Metro Cash & Carry"
              className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-[#1E293B] dark:text-slate-200 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-[#14532D]/20 focus:border-[#14532D] transition-colors"
              autoFocus
              required
            />
          </div>

          {/* Contact Person & Phone */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#1E293B] dark:text-slate-200 mb-1">
                Contact Person
              </label>
              <input
                type="text"
                value={contactPerson}
                onChange={(e) => setContactPerson(e.target.value)}
                placeholder="e.g. Sanjay Agarwal"
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-[#1E293B] dark:text-slate-200 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-[#14532D]/20 focus:border-[#14532D] transition-colors"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#1E293B] dark:text-slate-200 mb-1">
                Phone
              </label>
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+91 98XXX XXXXX"
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-[#1E293B] dark:text-slate-200 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-[#14532D]/20 focus:border-[#14532D] transition-colors"
              />
            </div>
          </div>

          {/* Email */}
          <div>
            <label className="block text-xs font-medium text-[#1E293B] dark:text-slate-200 mb-1">
              Email
            </label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="supplier@example.com"
              className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-[#1E293B] dark:text-slate-200 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-[#14532D]/20 focus:border-[#14532D] transition-colors"
            />
          </div>

          {/* Address */}
          <div>
            <label className="block text-xs font-medium text-[#1E293B] dark:text-slate-200 mb-1">
              Address
            </label>
            <textarea
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="Warehouse address..."
              rows={2}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-[#1E293B] dark:text-slate-200 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-[#14532D]/20 focus:border-[#14532D] transition-colors resize-none"
            />
          </div>

          {/* GST Number & Payment Terms */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#1E293B] dark:text-slate-200 mb-1">
                GST Number
              </label>
              <input
                type="text"
                value={gstNumber}
                onChange={(e) => setGstNumber(e.target.value)}
                placeholder="22AAAAA0000A1Z5"
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-[#1E293B] dark:text-slate-200 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-[#14532D]/20 focus:border-[#14532D] transition-colors font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#1E293B] dark:text-slate-200 mb-1">
                Payment Terms
              </label>
              <select
                value={paymentTerms}
                onChange={(e) => setPaymentTerms(e.target.value)}
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-[#1E293B] dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-[#14532D]/20 focus:border-[#14532D] transition-colors"
              >
                <option value="">Select...</option>
                {PAYMENT_TERMS_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Product Categories */}
          <div>
            <label className="block text-xs font-medium text-[#1E293B] dark:text-slate-200 mb-2">
              Product Categories
            </label>
            <div className="flex flex-wrap gap-1.5">
              {CATEGORIES.map((cat) => {
                const isSelected = categories.includes(cat);
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => {
                      triggerHaptic(10);
                      toggleCategory(cat);
                    }}
                    className={`text-[11px] px-2.5 py-1 rounded-full border font-medium transition-colors ${
                      isSelected
                        ? 'bg-[#14532D] text-white border-[#14532D]'
                        : 'bg-white dark:bg-slate-800 text-[#64748B] dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700'
                    }`}
                  >
                    {cat}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Notes */}
          <div>
            <label className="block text-xs font-medium text-[#1E293B] dark:text-slate-200 mb-1">
              Notes
            </label>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Delivery schedule, special terms..."
              rows={2}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-[#1E293B] dark:text-slate-200 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-[#14532D]/20 focus:border-[#14532D] transition-colors resize-none"
            />
          </div>

          {/* Active toggle (edit only) */}
          {isEditing && (
            <div className="flex items-center justify-between p-3 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
              <div>
                <p className="text-xs font-medium text-[#1E293B] dark:text-white">
                  Active Supplier
                </p>
                <p className="text-[10px] text-[#64748B] dark:text-slate-400">
                  Inactive suppliers are hidden from purchase orders
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsActive(!isActive)}
                className="relative"
              >
                <div
                  className={`w-9 h-5 rounded-full transition-colors ${
                    isActive ? 'bg-[#16A34A]' : 'bg-slate-300 dark:bg-slate-600'
                  }`}
                >
                  <div
                    className={`absolute top-0.5 w-4 h-4 rounded-full bg-white shadow-sm transition-transform ${
                      isActive ? 'left-[18px]' : 'left-0.5'
                    }`}
                  />
                </div>
              </button>
            </div>
          )}

          {/* Actions */}
          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="h-9 px-4 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-[#64748B] dark:text-slate-300 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || !name.trim()}
              className="h-9 px-4 rounded-lg bg-[#14532D] hover:bg-[#166534] text-white text-xs font-semibold flex items-center gap-1.5 shadow-2xs active:scale-[0.98] transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {saving ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Save className="w-3.5 h-3.5" />
              )}
              {isEditing ? 'Save Changes' : 'Add Supplier'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
