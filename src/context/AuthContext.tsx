'use client';

import React, { createContext, useContext, useState, useEffect } from 'react';
import { Store, User } from '@/lib/types';
import { StorageService } from '@/lib/storage';
import { STORE_BRANCHES, DEMO_USER } from '@/lib/sample-data';
import { syncEngine } from '@/lib/sync-engine';

interface AuthContextType {
  user: User | null;
  currentStore: Store;
  stores: Store[];
  isAuthenticated: boolean;
  loginWithGoogle: (email?: string, name?: string) => Promise<User>;
  loginWithPhone: (phone: string, otp: string) => Promise<User>;
  logout: () => void;
  switchStore: (storeId: string) => void;
  updateStoreProfile: (store: Store) => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(DEMO_USER);
  const [stores, setStores] = useState<Store[]>(STORE_BRANCHES);
  const [currentStore, setCurrentStore] = useState<Store>(STORE_BRANCHES[0]);

  useEffect(() => {
    // Load from storage
    const loadedStores = StorageService.getStores();
    setStores(loadedStores);

    const loadedUser = StorageService.getUser();
    setUser(loadedUser);

    StorageService.getStore().then((st) => {
      setCurrentStore(st);
    });

    // Listen for cross-tab store switch
    const unsubscribe = syncEngine.subscribe((payload) => {
      if (payload.type === 'STORE_SWITCHED' && payload.storeId) {
        const found = loadedStores.find((s) => s.id === payload.storeId);
        if (found) setCurrentStore(found);
      }
    });

    return () => unsubscribe();
  }, []);

  const loginWithGoogle = async (email = 'ramesh.kirana@gmail.com', name = 'Ramesh Sharma') => {
    const newUser: User = {
      id: `usr-${Date.now()}`,
      name: name || 'Ramesh Sharma',
      email: email,
      phone: '+91 98234 56789',
      role: 'owner',
      avatar: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=150&auto=format&fit=crop&q=80',
      auth_provider: 'google',
      store_id: currentStore.id,
    };
    setUser(newUser);
    StorageService.setUser(newUser);
    return newUser;
  };

  const loginWithPhone = async (phone: string, otp: string) => {
    const newUser: User = {
      id: `usr-${Date.now()}`,
      name: 'Ramesh Sharma',
      phone: phone || '+91 98234 56789',
      role: 'owner',
      auth_provider: 'phone',
      store_id: currentStore.id,
    };
    setUser(newUser);
    StorageService.setUser(newUser);
    return newUser;
  };

  const logout = () => {
    setUser(null);
    StorageService.setUser(null);
  };

  const switchStore = (storeId: string) => {
    const found = stores.find((s) => s.id === storeId);
    if (found) {
      setCurrentStore(found);
      StorageService.setCurrentStoreId(storeId);
    }
  };

  const updateStoreProfile = (updated: Store) => {
    setCurrentStore(updated);
    StorageService.setLocalStore(updated);
    setStores(StorageService.getStores());
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        currentStore,
        stores,
        isAuthenticated: Boolean(user),
        loginWithGoogle,
        loginWithPhone,
        logout,
        switchStore,
        updateStoreProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
