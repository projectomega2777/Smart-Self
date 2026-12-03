'use client';

import React, { useEffect, useState } from 'react';
import { LiveCounterView } from '@/components/counter/LiveCounterView';

export default function LiveCounterPage() {
  const [isPopout, setIsPopout] = useState(false);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      setIsPopout(params.get('popout') === '1');
    }
  }, []);

  return <LiveCounterView isPopout={isPopout} />;
}
