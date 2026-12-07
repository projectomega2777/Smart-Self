'use client';

import React from 'react';
import { AddStockPageView } from '@/components/inventory/AddStockPageView';
import { OwnerRouteGuard } from '@/components/OwnerRouteGuard';

export default function AddStockPage() {
  return (
    <OwnerRouteGuard>
      <AddStockPageView />
    </OwnerRouteGuard>
  );
}
