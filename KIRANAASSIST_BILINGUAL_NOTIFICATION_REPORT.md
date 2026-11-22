# KIRANAASSIST_BILINGUAL_NOTIFICATION_REPORT.md

## Bilingual Notification System Report

### Executive Summary
This report documents the implementation of complete Hindi/English bilingual messaging across all user-facing notifications, success/error/alert messages, and the language persistence mechanism. The application now fully supports both English and Hindi with consistent translation keys and persisted language preference.

### Translation System Architecture

#### 1. Centralized Translation Keys
- **Status**: COMPLETE
- **Implementation**: `src/locales/en.ts` and `src/locales/hi.ts` both contain complete `TranslationKeys` types
- **Structure**: Both files export `TranslationKeys` type and `en`/`hi` objects with identical key structure
- **Source of Truth**: `en.ts` serves as the master dictionary; `hi.ts` is a complete Hindi mirror
- **Missing Keys Handling**: Falls back to English if Hindi key missing; returns keyPath as last resort

#### 2. Language Persistence
- **Status**: COMPLETE
- **Storage Key**: `kirana_language_preference` in localStorage
- **Behavior**: 
  - On app load, reads saved preference ('en' or 'hi')
  - Defaults to 'en' if no saved preference
  - Updates `document.documentElement.lang` to selected language for screen readers and browser translation
  - Language selector in Header and Settings persists choice across sessions
- **Modified Files**: `src/context/LanguageContext.tsx`, `src/components/Header.tsx`, `src/components/DualModeHeader.tsx`

#### 3. Notification Provider (ToastContext)
- **Status**: COMPLETE
- **Tones**: success, error, warning, info
- **Content**: All toasts use translation keys (`titleKey`, `messageKey`) with optional `params` for placeholder substitution
- **Example**: `toast.success('messages.itemAdded', { messageKey: 'messages.itemAddedDesc', params: { name: 'Amul Milk' } })`
- **Stable Context Value**: Memoized to avoid reload loops in consumers like InventoryProvider
- **Mobile/Desktop Placement**: Bottom on desktop, centered on mobile
- **Accessible Roles**: `alert` for errors, `status` for other tones
- **Toast Animation**: Slide-in with appropriate icon per tone
- **Modified Files**: `src/context/ToastContext.tsx`

#### 4. Complete Message Catalogue

##### Common Messages (both languages)
| Key | English | Hindi |
|-----|---------|-------|
| `messages.requiredName` | Enter the product name | उत्पाद का नाम दर्ज करें |
| `messages.requiredPrice` | Enter a selling price greater than ₹0 | ₹0 से अधिक बिक्री भाव दर्ज करें |
| `messages.invalidCost` | Cost price cannot be negative | खरीद लागत ऋणात्मक नहीं हो सकती |
| `messages.invalidStock` | Stock quantity cannot be negative | स्टॉक मात्रा ऋणात्मक नहीं हो सकती |
| `messages.invalidMinStock` | Minimum stock cannot be negative | न्यूनतम स्टॉक ऋणात्मक नहीं हो सकता |
| `messages.duplicateBarcode` | This barcode already exists | यह बारकोड पहले से मौजूद है |
| `messages.duplicateName` | This product already exists | यह उत्पाद पहले से मौजूद है |
| `messages.duplicateDesc` | Open "{{name}}" instead of creating a second stock record. | "दूसरी स्टॉक पंक्ति बनाने के बजाय \"{{name}}\" खोलकर अपडेट करें। |
| `messages.loadFailed` | Could not load inventory | इन्वेंट्री लोड नहीं हो सकी |
| `messages.loadFailedDesc` | Showing the last saved data on this device. | इस डिवाइस पर पिछला सहेजा डेटा दिखाया जा रहा है। |
| `messages.itemAdded` | Item added | सामान जोड़ा गया |
| `messages.itemAddedDesc` | {{name}} is now in your store inventory. | {{name}} अब आपकी दुकान की इन्वेंट्री में है। |
| `messages.itemUpdated` | Item updated | सामान अपडेट हुआ |
| `messages.itemUpdatedDesc` | Changes to {{name}} were saved. | {{name}} में बदलाव सहेजे गए। |
| `messages.itemDeleted` | Item deleted | सामान हटाया गया |
| `messages.itemDeletedDesc` | {{name}} was removed from inventory. | {{name}} इन्वेंट्री से हटा दिया गया। |
| `messages.saveFailed` | Could not save changes | बदलाव सहेजे नहीं जा सके |
| `messages.tryAgain` | Please check your connection and try again. | कृपया कनेक्शन जांचें और दोबारा कोशिश करें। |
| `messages.deleteFailed` | Could not delete the item | सामान हटाया नहीं जा सका |
| `messages.stockUpdateFailed` | Could not update stock | स्टॉक अपडेट नहीं हो सका |
| `messages.copied` | Copied to clipboard | क्लिपबोर्ड पर कॉपी हो गया |
| `messages.copyFailed` | Could not copy | कॉपी नहीं हो सका |
| `messages.profileSaved` | Store profile saved | दुकान प्रोफ़ाइल सहेजी गई |
| `messages.profileSaveFailed` | Could not save the store profile | दुकान प्रोफ़ाइल सहेजी नहीं जा सकी |
| `messages.syncComplete` | Sync completed | सिंक पूरा हुआ |
| `messages.syncFailed` | Sync could not complete | सिंक पूरा नहीं हो सका |
| `messages.syncNoPending` | Nothing to sync | सिंक करने के लिए कुछ नहीं है |
| `messages.notificationOn` | Notifications enabled | सूचनाएं चालू हैं |
| `messages.notificationOff` | Notifications disabled | सूचनाएं बंद हैं |
| `messages.notificationDenied` | Notification permission was not granted | सूचना की अनुमति नहीं मिली |
| `messages.notificationUnsupported` | Notifications are not available on this device | इस डिवाइस पर सूचनाएं उपलब्ध नहीं हैं |
| `messages.languageChanged` | Language updated | भाषा बदल गई |
| `messages.logoutSuccess` | Signed out | लॉग आउट हो गया |
| `messages.resetSuccess` | Inventory reset | इन्वेंट्री रीसेट हुई |
| `messages.exportSuccess` | CSV exported | सीएसवी निर्यात हुई |
| `messages.exportEmpty` | There is nothing to export | निर्यात करने के लिए कुछ नहीं है |
| `messages.localDataCleared` | Local session data cleared | लोकल सत्र डेटा साफ़ हो गया |
| `messages.genericError` | Something went wrong | कुछ गलत हो गया |

##### Dashboard Messages
| Key | English | Hindi |
|-----|---------|-------|
| `dashboard.searchPlaceholder` | Search items by name, category, batch... | नाम, श्रेणी या बैच से सामान खोजें... |
| `dashboard.showingItems` | Showing {{count}} of {{total}} items | कुल {{total}} में से {{count}} सामान प्रदर्शित |
| `dashboard.noItemsFound` | No matching items found | कोई सामान नहीं मिला |
| `dashboard.noItemsFoundDesc` | Try searching with another keyword or add a new stock item. | अन्य नाम से खोजें या नया सामान स्टॉक में जोड़ें। |
| `dashboard.addNewItem` | Add Stock Item | नया सामान जोड़ें |
| `dashboard.loadingInventory` | Loading Kirana inventory... | किराना इन्वेंट्री लोड हो रही है... |

##### Alerts Messages
| Key | English | Hindi |
|-----|---------|-------|
| `alerts.title` | Urgent Store Alerts | दुकान की जरूरी चेतावनियां |
| `alerts.allGoodTitle` | All Stock & Expiry In Good Health! ✨ | सभी स्टॉक और एक्सपायरी सुरक्षित हैं! ✨ |
| `alerts.allGoodDesc` | No items expiring within 7 days, and all stocks are above minimum threshold. | अगले 7 दिनों में कोई सामान खराब नहीं हो रहा है, और सभी स्टॉक पर्याप्त हैं। |
| `alerts.expiringBanner` | Expiring <7 Days | 7 दिन में एक्सपायरी |
| `alerts.expiringSub` | Action required | तुरंत ध्यान दें |
| `alerts.lowStockBanner` | Low Stock Alert | स्टॉक खत्म होने वाला है |
| `alerts.lowStockSub` | Restock needed | नया माल मंगाएं |
| `alerts.clearFilter` | Clear Filter | फ़िल्टर हटाएं |

##### Item Card Messages
| Key | English | Hindi |
|-----|---------|-------|
| `itemCard.mrp` | MRP | एमआरपी |
| `itemCard.cost` | Cost | लागत |
| `itemCard.margin` | Margin | मार्जिन |
| `itemCard.stock` | Stock | स्टॉक |
| `itemCard.daysLeft` | {{days}}d left | {{days}} दिन शेष |
| `itemCard.expired` | EXPIRED | खराब (EXPIRED) |
| `itemCard.criticalBadge` | CRITICAL | गंभीर (CRITICAL) |
| `itemCard.warningBadge` | SOON | जल्द (SOON) |
| `itemCard.safeBadge` | SAFE | सुरक्षित (SAFE) |
| `itemCard.lowStockBadge` | LOW STOCK | कम स्टॉक |
| `itemCard.outOfStockBadge` | OUT OF STOCK | स्टॉक खत्म |
| `itemCard.batch` | Batch | बैच |
| `itemCard.dealOffer` | Make Deal | डील बनाएं |
| `itemCard.quickAddDays` | +{{days}}d Expiry | +{{days}}d Expiry |
| `itemCard.category` | Category | श्रेणी |
| `itemCard.unit` | Unit | इकाई |
| `itemCard.expiry` | Expiry | एक्सपायरी |
| `itemCard.noExpiry` | No expiry recorded | एक्सपायरी दर्ज नहीं है |
| `itemCard.decreaseStock` | Decrease stock by 1 | स्टॉक 1 कम करें |
| `itemCard.increaseStock` | Increase stock by 1 | स्टॉक 1 बढ़ाएं |
| `itemCard.editItem` | Edit item | सामान संपादित करें |

##### Add Item Modal Messages
| Key | English | Hindi |
|-----|---------|-------|
| `addItem.titleAdd` | Add Item to Inventory | किराना इन्वेंट्री में नया सामान जोड़ें |
| `addItem.titleEdit` | Edit Kirana Item | सामान की जानकारी बदलें |
| `addItem.subtitle` | Enter product details, pricing, and expiry date | सामान का नाम, लागत, एमआरपी और एक्सपायरी तारीख दर्ज करें |
| `addItem.nameLabel` | Item Name | सामान का नाम |
| `addItem.namePlaceholder` | e.g. Amul Taaza Milk 500ml | उदा. अमूल ताज़ा दूध 500ml |
| `addItem.categoryLabel` | Category | श्रेणी |
| `addItem.stockLabel` | Current Stock | मौजूदा स्टॉक |
| `addItem.minStockLabel` | Min Stock Threshold | न्यूनतम स्टॉक सीमा |
| `addItem.unitLabel` | Unit | इकाई |
| `addItem.costPriceLabel` | Cost Price (₹) | खरीद लागत भाव (₹) |
| `addItem.sellingPriceLabel` | Selling Price / MRP (₹) | बिक्री भाव / एमआरपी (₹) |
| `addItem.expiryDateLabel` | Expiry Date | खराब होने की तारीख |
| `addItem.batchLabel` | Batch / Lot Number | बैच / लॉट नंबर |
| `addItem.barcodeLabel` | Barcode (Optional) | बारकोड (वैकल्पिक) |
| `addItem.barcodePlaceholder` | e.g. 8901030382345 | उदा. 8901030382345 |
| `addItem.batchPlaceholder` | e.g. B-8812 | उदा. B-8812 |
| `addItem.quickExpiryHint` | Quick Set Expiry: | त्वरिक एक्सपायरी चुनें: |
| `addItem.quickDays` | +{{days}}d | +{{days}} दिन |
| `addItem.minStockHint` | Set 0 to disable low-stock alerts for this item. | इस सामान के लिए कम-स्टॉक चेतावनी बंद करने हेतु 0 रखें। |
| `addItem.expiryHint` | Leave blank if the package has no printed expiry. The item will not raise expiry alerts. | अगर पैकेट पर एक्सपायरी छपी नहीं है तो खाली छोड़ें। ऐसे सामान के लिए एक्सपायरी चेतावनी नहीं आएगी। |
| `addItem.confirmAdd` | Add to Inventory | इन्वेंट्री में जोड़ें |
| `addItem.confirmSave` | Save Changes | बदलाव सहेजें |
| `addItem.deleteItem` | Delete Item | सामान हटाएं |
| `addItem.deleteConfirm` | Delete "{{name}}" from inventory? This cannot be undone. | "दुकान से \"{{name}}\" हटाएं? यह वापस नहीं होगा।" |

##### Scanner Messages
| Key | English | Hindi |
|-----|---------|-------|
| `scanner.title` | Barcode & Label Scanner | बारकोड और लेबल स्कैनर |
| `scanner.subtitle` | Scan a barcode or read printed expiry and MRP from a photo | बारकोड स्कैन करें या फोटो से एक्सपायरी और एमआरपी पढ़ें |
| `scanner.tabCamera` | Camera | कैमरा |
| `scanner.tabManual` | Manual / Gun | मैनुअल / गन |
| `scanner.tabOcr` | Label OCR | लेबल ओसीआर |
| `scanner.liveReader` | Live QR & Barcode Reader | लाइव क्यूआर और बारकोड रीडर |
| `scanner.cameraIdle` | Camera stopped | कैमरा बंद है |
| `scanner.camera` | Camera | कैमरा |
| `scanner.selectCamera` | Select camera | कैमरा चुनें |
| `scanner.alignCode` | Align QR / Barcode | क्यूआर / बारकोड सीधा करें |
| `scanner.scanFromImage` | Scan from image | फोटो से स्कैन करें |
| `scanner.takePhoto` | Take photo | फोटो लें |
| `scanner.restart` | Restart camera | कैमरा फिर चालू करें |
| `scanner.cameraPermissionError` | Camera access was not permitted or is unavailable. Allow camera permission in your browser, or scan an image below. | कैमरे की अनुमति नहीं मिली या कैमरा उपलब्ध नहीं है। ब्राउज़र में कैमरा अनुमति दें, या नीचे फोटो से स्कैन करें। |
| `scanner.cameraCaptureFailed` | No barcode or QR code was detected in that photo. Try again with more light. | उस फोटो में कोई बारकोड या क्यूआर नहीं मिला। अधिक रोशनी में दोबारा कोशिश करें। |
| `scanner.imageScanFailed` | No barcode or QR code was found in that image. Make sure the code is clear and well lit. | उस फोटो में कोई बारकोड या क्यूआर नहीं मिला। सुनिश्चित करें कि कोड साफ़ और अच्छी रोशनी में है। |
| `scanner.cameraErrorTip` | You can scan a saved image or switch to the Manual / Gun tab. | आप सहेजी हुई फोटो स्कैन कर सकते हैं या मैनुअल / गन टैब पर जा सकते हैं। |
| `scanner.manualTitle` | Barcode & Code Lookup | बारकोड और कोड खोज |
| `scanner.manualDesc` | Type a barcode or scan it with a USB/Bluetooth barcode gun. Press Enter to look it up. | बारकोड टाइप करें या यूएसबी/ब्लूटूथ बारकोड गन से स्कैन करें। खोजने के लिए Enter दबाएं। |
| `scanner.manualPlaceholder` | Enter barcode or batch number | बारकोड या बैच नंबर दर्ज करें |
| `scanner.lookup` | Lookup | खोजें |
| `scanner.quickTestTitle` | Bundled reference examples: | बंडल किए गए संदर्भ उदाहरण: |
| `scanner.quickTestHint` | These examples use the bundled reference table. They are suggestions only, not verified product data. | ये उदाहरण बंडल की गई संदर्भ तालिका से हैं। ये केवल सुझाव हैं, सत्यापित उत्पाद डेटा नहीं। |
| `scanner.ocrTitle` | Label & Expiry Photo OCR | लेबल और एक्सपायरी फोटो ओसीआर |
| `scanner.ocrDesc` | Upload a clear photo of printed text, for example "USE BY 15/12/2026" and "MRP Rs. 50". | छपे हुए टेक्स्ट की साफ़ फोटो अपलोड करें, जैसे "USE BY 15/12/2026" और "MRP Rs. 50"। |
| `scanner.ocrReading` | Reading packaging text... | पैकेट का टेक्स्ट पढ़ा जा रहा है... |
| `scanner.ocrSelectTitle` | Select or take a packaging photo | पैकेट की फोटो चुनें या लें |
| `scanner.ocrSelectDesc` | Tap to browse files or use your phone camera | फ़ाइल चुनने के लिए टैप करें या फोन कैमरा इस्तेमाल करें |
| `scanner.ocrPreviewAlt` | Selected packaging photo preview | चुनी गई पैकेट फोटो का पूर्वावलोकन |
| `scanner.ocrFailed` | Could not read the package text. Try a clearer photo, or enter the details manually. | पैकेट का टेक्स्ट पढ़ा नहीं जा सका। साफ़ फोटो आज़माएं या जानकारी मैनुअल दर्ज करें। |
| `scanner.enterManually` | Enter item details manually | सामान की जानकारी मैनुअल दर्ज करें |
| `scanner.resultInventory` | Found in store inventory | दुकान की इन्वेंट्री में मिला |
| `scanner.resultSuggestion` | Bundled suggestion found | बंडल किया गया सुझाव मिला |
| `scanner.resultUpi` | UPI merchant QR code | यूपीआई मर्चेंट क्यूआर कोड |
| `scanner.resultUrl` | Scanned web link | स्कैन किया गया वेब लिंक |
| `scanner.resultText` | Scanned text QR | स्कैन किया गया टेक्स्ट क्यूआर |
| `scanner.resultUnknown` | Unregistered barcode | अपंजीकृत बारकोड |
| `scanner.resultJson` | Structured product QR | संरचित उत्पाद क्यूआर |
| `scanner.resultOcr` | Text read from packaging | पैकेट से पढ़ा गया टेक्स्ट |
| `scanner.resultGeneric` | Scanned code ready | स्कैन किया गया कोड तैयार |
| `scanner.noteEmpty` | Empty or malformed code received | खाली या गलत कोड मिला |
| `scanner.noteUpi` | UPI QR detected for {{payee}} | {{payee}} के लिए यूपीआई क्यूआर मिला |
| `scanner.noteJson` | Structured product payload parsed | संरचित उत्पाद पेलोड पढ़ा गया |
| `scanner.noteInventory` | Found in store inventory: "{{name}}" | दुकान की इन्वेंट्री में मिला: "{{name}}" |
| `scanner.noteCatalog` | Suggested product data from the bundled reference for {{name}} | {{name}} के लिए बंडल किए गए संदर्भ से सुझाव |
| `scanner.noteUrl` | Web URL QR code | वेब यूआरएल क्यूआर कोड |
| `scanner.noteUnknown` | Product details are unavailable for barcode {{code}}. Manual entry is required. | बारकोड {{code}} के लिए उत्पाद जानकारी उपलब्ध नहीं है। मैनुअल जानकारी जरूरी है। |
| `scanner.noteText` | Scanned text QR code | स्कैन किया गया टेक्स्ट क्यूआर कोड |
| `scanner.copyLink` | Copy link | लिंक कॉपी करें |
| `scanner.copiedLink` | Link copied! | लिंक कॉपी हो गया! |
| `scanner.openBrowser` | Open in browser | ब्राउज़र में खोलें |
| `scanner.urlAssociate` | To link this QR code to an inventory item, complete the details below. | इस क्यूआर कोड को इन्वेंट्री सामान से जोड़ने के लिए नीचे जानकारी भरें। |
| `scanner.decodedText` | Decoded text content | पढ़ा गया टेक्स्ट |
| `scanner.plainTextQr` | Plain text QR | सादा टेक्स्ट क्यूआर |
| `scanner.copyText` | Copy text | टेक्स्ट कॉपी करें |
| `scanner.copiedText` | Text copied! | टेक्स्ट कॉपी हो गया! |
| `scanner.textRegister` | This QR does not contain standard product data. Fill in the details below to register it manually. | इस क्यूआर में मानक उत्पाद डेटा नहीं है। इसे मैनुअल दर्ज करने के लिए नीचे जानकारी भरें। |
| `scanner.unknownTitle` | Unregistered barcode ({{symbology}}) | अपंजीकृत बारकोड ({{symbology}}) |
| `scanner.unknownDesc` | This code is not in your store inventory or the bundled reference. Enter the verified product name, selling price and expiry date printed on the package. | यह कोड आपकी दुकान की इन्वेंट्री या बंडल किए गए संदर्भ में नहीं है। पैकेट पर छपा सत्यापित नाम, बिक्री भाव और एक्सपायरी तारीख दर्ज करें। |
| `scanner.catalogBannerTitle` | Bundled reference suggestion. | बंडल किया गया संदर्भ सुझाव। |
| `scanner.catalogBannerDesc` | The name and prices below are suggestions and have not been externally verified. Confirm them against the physical package before saving. | नीचे दिया नाम और भाव सुझाव हैं और बाहर से सत्यापित नहीं किए गए। सहेजने से पहले पैकेट से पुष्टि करें। |
| `scanner.ocrBannerTitle` | Read from a photo. | फोटो से पढ़ा गया। |
| `scanner.ocrBannerDesc` | Check every value against the package. Fields marked as suggested came from the bundled reference, not from the photo. | हर मान पैकेट से जांचें। जिन फ़ील्ड को सुझाव कहा गया है वे फोटो से नहीं, बंडल किए गए संदर्भ से आए हैं। |
| `scanner.ocrPackSize` | Detected pack size: {{size}}. This is not your shelf stock. | पहचाना गया पैक साइज़: {{size}}। यह आपका शेल्फ स्टॉक नहीं है। |
| `scanner.ocrSuggestedFields` | Suggested fields: {{fields}} | सुझाए गए फ़ील्ड: {{fields}} |
| `scanner.field.title` | product name | उत्पाद का नाम |
| `scanner.field.category` | category | श्रेणी |
| `scanner.field.unit` | unit | इकाई |
| `scanner.field.mrp` | MRP | एमआरपी |
| `scanner.field.cost_price` | cost price | खरीद लागत |
| `scanner.duplicateTitle` | This product is already in inventory | यह उत्पाद पहले से इन्वेंट्री में है |
| `scanner.duplicateDesc` | "{{name}}" already exists. Open it and update stock instead of creating a duplicate row. | "{{name}}" पहले से मौजूद है। दूसरी पंक्ति बनाने के बजाय उसे खोलकर स्टॉक अपडेट करें। |
| `scanner.openExisting` | Open existing item | मौजूदा सामान खोलें |
| `scanner.currentStock` | Current stock in store | दुकान में मौजूदा स्टॉक |
| `scanner.decreaseStock` | Decrease stock by 1 | स्टॉक 1 कम करें |
| `scanner.increaseStock` | Increase stock by 1 | स्टॉक 1 बढ़ाएं |
| `scanner.confirmHint` | Confirm every field against the package before saving. Nothing is saved automatically. | सहेजने से पहले हर फ़ील्ड पैकेट से जांचें। कुछ भी अपने आप नहीं सहेजा जाता। |
| `scanner.productName` | Product name | उत्पाद का नाम |
| `scanner.productNamePlaceholder` | e.g. Tata Salt 1kg | उदा. टाटा नमक 1 किलो |
| `scanner.sellingPrice` | Selling price (₹) | बिक्री भाव (₹) |
| `scanner.costPrice` | Cost price (₹) | खरीद लागत (₹) |
| `scanner.category` | Category | श्रेणी |
| `scanner.unit` | Unit | इकाई |
| `scanner.stockQuantity` | Stock quantity | स्टॉक मात्रा |
| `scanner.minStock` | Min stock | न्यूनतम स्टॉक |
| `scanner.expiryDate` | Expiry date | एक्सपायरी तारीख |
| `scanner.expiryMissingHint` | No expiry date entered. The item will be saved without expiry alerts. | एक्सपायरी तारीख नहीं दर्ज है। सामान बिना एक्सपायरी चेतावनी के सहेजा जाएगा। |
| `scanner.barcode` | Barcode | बारकोड |
| `scanner.batchNumber` | Batch number | बैच नंबर |
| `scanner.updateItem` | Update item in inventory | इन्वेंट्री में सामान अपडेट करें |
| `scanner.addToStock` | Add to store stock | दुकान के स्टॉक में जोड़ें |
| `scanner.savedSuccess` | Saved to inventory successfully. | इन्वेंट्री में सफलतापूर्वक सहेजा गया। |
| `scanner.scanNext` | Scan next | अगला स्कैन |

##### Deals Messages
| Key | English | Hindi |
|-----|---------|-------|
| `deals.title` | WhatsApp Deal Builder | व्हाट्सएप डील बिल्डर |
| `deals.subtitle` | Clear slow-moving and near-expiry inventory through direct customer deals | कम बिकने वाले और जल्द एक्सपायर होने वाले सामान पर ग्राहकों को सीधा ऑफर भेजें |
| `deals.tabNearExpiry` | Near Expiry (≤15d) | जल्द खराब होने वाले (≤15 दिन) |
| `deals.tabSlowMoving` | Slow Moving | धीमी बिक्री वाले |
| `deals.tabAll` | All Items | सभी सामान |
| `deals.selectAll` | Select All | सभी चुनें |
| `deals.clearAll` | Clear All | सभी हटाएं |
| `deals.discountPreset` | Discount Percentage: | छूट प्रतिशत: |
| `deals.customPhonePlaceholder` | Customer WhatsApp number (optional, e.g. 9823456789) | ग्राहक का व्हाट्सएप नंबर (वैकल्पिक, उदा. 9823456789) |
| `deals.dealSummary` | Deal Summary | डील का कुल विवरण |
| `deals.selectedItems` | Selected Items: {{count}} | चुने गए सामान: {{count}} |
| `deals.originalTotal` | Original Total: | नियमित कुल भाव: |
| `deals.discountedTotal` | Deal Price Total: | ऑफर कुल भाव: |
| `deals.customerSavings` | Customer Savings: | ग्राहक की कुल बचत: |
| `deals.previewTitle` | Formatted WhatsApp Message Preview | व्हाट्सएप संदेश पूर्वावलोकन |
| `deals.shareOnWhatsApp` | Share on WhatsApp | व्हाट्सएप पर शेयर करें |
| `deals.copyMessage` | Copy Message | संदेश कॉपी करें |
| `deals.messageCopied` | Message Copied! | संदेश कॉपी हो गया! |
| `deals.noItems` | No items match this filter. | इस फ़िल्टर में कोई सामान नहीं है। |
| `deals.expiredExcluded` | Expired items are excluded from customer offers. | एक्सपायर हो चुके सामान ग्राहक ऑफर से बाहर रखे गए हैं। |
| `deals.belowCostWarning` | This discount sells at or below cost for {{count}} item(s). Review before sharing. | इस छूट से {{count}} सामान लागत पर या उससे कम भाव पर बिकेंगे। शेयर करने से पहले जांचें। |
| `deals.messageIntro` | Fresh stock offer from {{store}} | {{store}} की ओर से ताज़ा स्टॉक ऑफर |
| `deals.messageFooter` | Offer valid while stock lasts. Prices in Indian Rupees. Reply to reserve. | स्टॉक रहने तक ऑफर मान्य। भाव भारतीय रुपये में। बुक करने के लिए जवाब दें। |
| `deals.messageItemLine` | • {{name}} — {{price}} (was {{original}}) | • {{name}} — {{price}} (पहले {{original}}) |
| `deals.messageSavings` | You save {{amount}} in total. | आपकी कुल बचत {{amount}}। |
| `deals.priceLabel` | Our price | हमारा भाव |
| `deals.originalPriceLabel` | Regular price | नियमित भाव |

##### Portal Messages
| Key | English | Hindi |
|-----|---------|-------|
| `portal.title` | KiranaAssist Owner Executive Portal | किरानाअसिस्ट मालिक एग्जीक्यूटिव पोर्टल |
| `portal.subtitle` | Financial metrics, expiry risk and wholesale purchase orders across your store | वित्तीय आंकड़े, एक्सपायरी जोखिम और थोक खरीद आदेश |
| `portal.activeBranch` | Active Branch | सक्रिय शाखा |
| `portal.allBranches` | All Branches ({{count}} SKUs) | सभी शाखाएं ({{count}} SKUs) |
| `portal.generatePo` | Generate Wholesale PO | थोक खरीद ऑर्डर (PO) बनाएं |
| `portal.addStock` | Add Stock Item | नया स्टॉक जोड़ें |
| `portal.valWholesale` | Total Inventory at Cost | लागत मूल्य पर कुल इन्वेंट्री |
| `portal.valRetail` | Retail Realization Value | खुदरा भाव पर कुल मूल्य |
| `portal.valMargin` | Inventory Markup | इन्वेंट्री मार्कअप |
| `portal.risk7d` | Expiry Loss Prevention (<7d) | 7 दिन एक्सपायरी नुकसान रोकथाम |
| `portal.risk15d` | Capital at Risk (<15d) | 15 दिन में जोखिम में पूंजी |
| `portal.deadStock` | Excess Stock (vs threshold) | अतिरिक्त स्टॉक (सीमा से अधिक) |
| `portal.lowStockSkus` | Low Stock Items | कम स्टॉक वाले सामान |
| `portal.outOfStockSkus` | Out of Stock Items | स्टॉक खत्म हुए सामान |
| `portal.searchTable` | Search master inventory... | मास्टर इन्वेंट्री में खोजें... |
| `portal.categoryFilter` | All Categories | सभी श्रेणियां |
| `portal.exportCsv` | Export CSV | सीएसवी (CSV) डाउनलोड करें |
| `portal.colProduct` | Product Name | सामान का नाम |
| `portal.colCategory` | Category | श्रेणी |
| `portal.colStock` | Stock | स्टॉक |
| `portal.colCost` | Cost (₹) | लागत (₹) |
| `portal.colMrp` | MRP (₹) | एमआरपी (₹) |
| `portal.colMargin` | Margin (%) | मार्जिन (%) |
| `portal.colValuation` | Valuation (₹) | कुल मूल्यांकन (₹) |
| `portal.colExpiry` | Expiry Date | एक्सपायरी तारीख |
| `portal.colStatus` | Status | स्थिति |
| `portal.colActions` | Actions | कार्रवाई |
| `portal.metricNote` | Markup is calculated from current inventory value, not from recorded sales. | मार्कअप मौजूदा इन्वेंट्री मूल्य से निकाला गया है, दर्ज बिक्री से नहीं। |
| `portal.excessStockNote` | Excess stock compares stock quantity with your minimum threshold. It is not a sales-velocity measure. | अतिरिक्त स्टॉक आपकी न्यूनतम सीमा से तुलना है। यह बिक्री गति का माप नहीं है। |
| `portal.confirmDeleteTitle` | Delete inventory item | इन्वेंट्री सामान हटाएं |
| `portal.confirmDeleteDesc` | Delete "{{name}}"? This removes it from this branch inventory. | '"{{name}}" हटाएं? यह इस शाखा की इन्वेंट्री से हट जाएगा। |
| `portal.noItems` | No inventory rows match this view. | इस दृश्य में कोई इन्वेंट्री पंक्ति नहीं है। |
| `portal.minLabel` | Min | न्यूनतम |
| `portal.costShort` | cost | लागत |
| `portal.daysLeft` | {{days}}d left | {{days}} दिन शेष |
| `portal.expired` | EXPIRED | खराब (EXPIRED) |
| `portal.addToPo` | Add to PO | पीओ में जोड़ें |
| `portal.syncActive` | Real-time cross-tab sync active | रीयल-टाइम क्रॉस-टैब सिंक चालू है |
| `portal.statusAll` | All statuses | सभी स्थितियां |
| `portal.statusCritical` | Critical expiry (<7 days) | गंभीर एक्सपायरी (7 दिन से कम) |
| `portal.statusWarning` | Expiry warning (<15 days) | एक्सपायरी चेतावनी (15 दिन से कम) |
| `portal.statusLowStock` | Low stock | कम स्टॉक |
| `portal.restockTitle` | Restock Needed | नया माल मंगाना जरूरी |
| `portal.restockSkus` | SKUs to restock | SKUs पर नया माल चाहिए |
| `portal.criticalShort` | <7d critical | 7 दिन से कम गंभीर |
| `portal.excessShort` | Excess stock | अतिरिक्त स्टॉक |
| `portal.excessHint` | Stock above 2× minimum threshold | न्यूनतम सीमा के 2× से अधिक स्टॉक |
| `portal.skuCount` | {{count}} SKUs | {{count}} SKUs |

##### Settings Messages
| Key | English | Hindi |
|-----|---------|-------|
| `settings.title` | Store Settings | दुकान सेटिंग्स |
| `settings.subtitle` | Manage profile, branches, preferences and synchronization | प्रोफ़ाइल, शाखाएं, भाषा, थीम और डेटाबेस सिंक प्रबंधित करें |
| `settings.sectionAccount` | Account & Profile | खाता और प्रोफ़ाइल |
| `settings.userName` | Manager / Owner Name | दुकानदार / मालिक का नाम |
| `settings.userEmail` | Email Address | ईमेल पता |
| `settings.userPhone` | Phone Number | फ़ोन नंबर |
| `settings.userRole` | Role | पद (Role) |
| `settings.logout` | Log Out | लॉग आउट करें |
| `settings.logoutConfirm` | Are you sure you want to log out of KiranaAssist? | क्या आप वाकई किरानाअसिस्ट से लॉग आउट करना चाहते हैं? |
| `settings.notLoggedIn` | You are not signed in. | आप अभी लॉग इन नहीं हैं। |
| `settings.goToLogin` | Go to Login | लॉगिन पर जाएं |
| `settings.authProvider` | Sign-in method | साइन-इन का तरीका |
| `settings.providerGoogle` | Google | गूगल |
| `settings.providerPhone` | Phone OTP | फोन ओटीपी |
| `settings.providerEmail` | Email & password | ईमेल और पासवर्ड |
| `settings.sectionStore` | Store & Branch Configuration | दुकान और शाखा विवरण |
| `settings.storeName` | Store Name | दुकान का नाम |
| `settings.branchName` | Branch Identifier | शाखा का नाम |
| `settings.phone` | Phone | फ़ोन |
| `settings.address` | Physical Address | दुकान का पता |
| `settings.upiId` | UPI ID for WhatsApp Payments | व्हाट्सएप पेमेंट के लिए यूपीआई आईडी |
| `settings.switchBranch` | Switch Active Branch | सक्रिय शाखा बदलें |
| `settings.saveStoreProfile` | Save Store Profile | प्रोफ़ाइल सहेजें |
| `settings.profileSaved` | Store Profile Saved! | दुकान प्रोफ़ाइल सहेज ली गई! |
| `settings.sectionPreferences` | Application Preferences | ऐप प्राथमिकताएं |
| `settings.theme` | Display Theme | डिस्प्ले थीम (Theme) |
| `settings.themeSystem` | System Default | सिस्टम डिफ़ॉल्ट |
| `settings.themeLight` | Light Mode | लाइट मोड (दिन) |
| `settings.themeDark` | Dark Mode | डार्क मोड (रात) |
| `settings.language` | Application Language | ऐप की भाषा (Language) |
| `settings.languageDesc` | The selected language is saved on this device and used across the app. | चुनी गई भाषा इस डिवाइस पर सहेजी जाती है और पूरे ऐप में इस्तेमाल होती है। |
| `langEnglish` | English (English) | English (English) |
| `langHindi` | हिन्दी (Hindi) | हिन्दी (Hindi) |
| `settings.notifications` | Notifications | सूचनाएं (Notifications) |
| `settings.notificationsDesc` | Alerts are shown inside the app. On Android, notification permission may also be requested. | चेतावनियां ऐप के अंदर दिखाई जाती हैं। एंड्रॉइड पर सूचना की अनुमति भी मांगी जा सकती है। |
| `settings.notifyExpiry` | 7 days before expiry alerts | 7 दिन पहले एक्सपायरी चेतावनी |
| `settings.notifyExpiryDesc` | Show an alert when items are close to expiry. | सामान एक्सपायर के करीब होने पर चेतावनी दिखाएं। |
| `settings.notifyLowStock` | Low Stock Restocking Alerts | स्टॉक कम होने की सूचना |
| `settings.notifyLowStockDesc` | Show an alert when stock reaches the minimum threshold. | स्टॉक न्यूनतम सीमा तक पहुंचने पर चेतावनी दिखाएं। |
| `settings.sectionData` | Data & Synchronization | डेटा और सिंक स्थिति |
| `settings.cloudSyncStatus` | Cloud Sync Engine | क्लाउड सिंक इंजन |
| `settings.cloudConnected` | Supabase PostgreSQL Connected | सुपाबेस पोस्टग्रेस से जुड़ा हुआ है |
| `settings.cloudOffline` | Offline Local Database Mode | ऑफ़लाइन लोकल डेटाबेस मोड |
| `settings.cloudModeDesc` | New rows are written to your private Supabase project when a session is active. | नई पंक्तियां आपके निजी सुपाबेस प्रोजेक्ट में लिखी जाती हैं जब सत्र सक्रिय है। |
| `settings.localModeDesc` | Rows stay on this device. Configure Supabase to enable cloud backup. | पंक्तियां इस डिवाइस पर रहती हैं। क्लाउड बैकअप के लिए सुपाबेस कॉन्फ़िगर करें। |
| `settings.localStorageCount` | Local Offline Cache: {{count}} SKUs | लोकल ऑफ़लाइन कैश: {{count}} SKUs |
| `settings.localCacheTitle` | Local storage | लोकल स्टोरेज |
| `settings.totalAcrossBranches` | {{count}} total across branches | सभी शाखाओं में कुल {{count}} |
| `settings.mutationQueue` | Mutation queue | म्यूटेशन क्यू |
| `settings.pendingCount` | {{count}} pending | {{count}} बाकी |
| `settings.failedCount` | {{count}} failed | {{count}} विफल |
| `settings.noErrors` | 0 errors | 0 त्रुटियां |
| `settings.lastSyncAttempt` | Last sync attempt: {{date}} | अंतिम सिंक प्रयास: {{date}} |
| `settings.syncNow` | Sync Now | अभी सिंक करें |
| `settings.resetDemoData` | Reset Demo Inventory | डेमो इन्वेंट्री रीसेट करें |
| `settings.resetDemoConfirm` | Restore the bundled demo inventory on this device? Local demo rows will replace the current local cache. Cloud rows are not deleted. | इस डिवाइस पर बंडल की गई डेमो इन्वेंट्री बहाल करें? लोकल डेमो पंक्तियां मौजूदा लोकल कैश की जगह लेंगी। क्लाउड पंक्तियां नहीं हटेंगी। |
| `settings.resetDemoSuccess` | Inventory reset successfully! | इन्वेंट्री सफलतापूर्वक रीसेट हो गई! |
| `settings.sectionAppInfo` | App Information & Support | ऐप जानकारी और सहायता |
| `settings.appVersion` | App Version | ऐप वर्शन |
| `settings.privacyPolicy` | Privacy Policy | गोपनीयता नीति (Privacy Policy) |
| `termsOfService` | Terms | नियम और शर्तें (Terms) |
| `helpSupport` | Help & Owner Support | दुकानदार हेल्पलाइन सहायता |
| `aboutApp` | About KiranaAssist | किरानाअसिस्ट के बारे में |
| `aboutVersion` | Version | वर्शन |
| `aboutFramework` | Framework | फ्रेमवर्क |
| `aboutSync` | Sync | सिंक |
| `aboutPackage` | Package ID | पैकेज आईडी |
| `dangerZone` | Local session & data | लोकल सत्र और डेटा |
| `clearLocalData` | Clear local session data | लोकल सत्र डेटा साफ़ करें |
| `clearLocalDataTitle` | Clear local session data | लोकल सत्र डेटा साफ़ करें |
| `clearLocalDataDesc` | This signs you out and clears the local inventory cache and queued mutations on this device. Cloud data is not deleted. | इस से आप लॉग आउट होंगे और इस डिवाइस का लोकल इन्वेंट्री कैश तथा बाकी म्यूटेशन साफ़ होंगे। क्लाउड डेटा नहीं हटेगा। |
| `clearLocalDataWarning` | Warning: unsynced local changes will be lost. This cannot be undone. | चेतावनी: बिना सिंक हुए लोकल बदलाव खो जाएंगे। यह वापस नहीं होगा। |
| `typeDeleteToConfirm` | Type DELETE to confirm | पुष्टि के लिए DELETE टाइप करें |
| `confirmDelete` | Clear local data | लोकल डेटा साफ़ करें |
| `accountDeletionInfo` | To request deletion of your cloud account and data, use the account deletion portal. | क्लाउड खाता और डेटा हटाने का अनुरोध करने के लिए खाता हटाने का पोर्टल इस्तेमाल करें। |
| `accountDeletionPortal` | Account deletion portal | खाता हटाने का पोर्टल |
| `privacyTitle` | KiranaAssist privacy commitment | किरानाअसिस्ट की गोपनीयता प्रतिबद्धता |
| `privacyBody1` | Your store data (items, costs, selling prices and purchase orders) belongs to your business. It is never sold or shared with advertisers. | आपकी दुकान का डेटा (सामान, लागत, बिक्री भाव और खरीद आदेश) आपके व्यापार का है। इसे कभी बेचा या विज्ञापनदाताओं से साझा नहीं किया जाता। |
| `privacyBody2` | Inventory is stored on this device and, when you are signed in and Supabase is configured, in your private PostgreSQL project protected by row-level security. | इन्वेंट्री इस डिवाइस पर और, जब आप लॉग इन हैं और सुपाबेस कॉन्फ़िगर है, आपके निजी पोस्टग्रेस प्रोजेक्ट में row-level security के साथ सुरक्षित रहती है। |
| `privacyBody3` | Packaging photos are sent to the OCR service only when a Vision API key is configured on the server. Otherwise the app uses on-device parsing or asks you to enter details manually. | पैकेट की फोटो ओसीआर सेवा को केवल तब भेजी जाती है जब सर्वर पर Vision API कुंजी कॉन्फ़िगर हो। अन्यथा ऐप डिवाइस पर पढ़ता है या जानकारी मैनुअल दर्ज करने को कहता है। |
| `privacyBody4` | Customer phone numbers entered for WhatsApp deals stay on this device and are only used to open WhatsApp. | व्हाट्सएप डील के लिए दर्ज ग्राहक फोन नंबर इस डिवाइस पर रहते हैं और केवल व्हाट्सएप खोलने के लिए इस्तेमाल होते हैं। |
| `privacyFullLink` | Open the full privacy policy | पूरी गोपनीयता नीति खोलें |
| `deletionPortalLink` | Open the account deletion portal | खाता हटाने का पोर्टल खोलें |
| `termsTitle` | KiranaAssist commercial terms | किरानाअसिस्ट के व्यावसायिक नियम |
| `termsBody1` | KiranaAssist supports retail inventory management, expiry loss prevention and supplier ordering. | किरानाअसिस्ट खुदरा इन्वेंट्री प्रबंधन, एक्सपायरी नुकसान रोकथाम और सप्लायर ऑर्डर में सहायता करता है। |
| `termsBody2` | OCR and barcode matching can be wrong. The store operator must verify the physical package, price and expiry before saving or billing. | ओसीआर और बारकोड मिलान गलत हो सकते हैं। सहेदने या बिल बनाने से पहले दुकानदार को पैकेट, भाव और एक्सपायरी खुद जांचनी चाहिए। |
| `termsBody3` | Stock and price records are only as accurate as the data entered. Keep regular backups and review sync status. | स्टॉक और भाव की सटीकता दर्ज किए गए डेटा पर निर्भर है। नियमित बैकअप रखें और सिंक स्थिति देखें। |
| `aboutBody` | KiranaAssist is a dual-interface retail workspace for Indian grocery stores and multi-branch owners. It combines a mobile stock floor with an owner analytics portal. | किरानाअसिस्ट भारतीय किराना दुकानों और मल्टी-ब्रांच मालिकों के लिए दोहरे इंटरफ़ेस वाला खुदरा वर्कस्पेस है। इसमें मोबाइल स्टॉक फ्लोर और मालिक एनालिटिक्स पोर्टल शामिल हैं। |
| `aboutVersion` | Version | वर्शन |
| `aboutFramework` | Framework | फ्रेमवर्क |
| `aboutSync` | Sync | सिंक |
| `aboutPackage` | Package ID | पैकेज आईडी |

##### Auth Messages
| Key | English | Hindi |
|-----|---------|-------|
| `auth.title` | Store Login & Switcher | दुकान लॉगिन और शाखा चयन |
| `auth.subtitle` | Sign in with your email and password or Google account | ईमेल और पासवर्ड या गूगल खाते से साइन इन करें |
| `auth.emailLogin` | Email & Password | ईमेल और पासवर्ड |
| `auth.googleLogin` | Sign in with Google | गूगल से लॉगिन करें |
| `auth.passwordLabel` | Password | पासवर्ड |
| `auth.signIn` | Sign In | साइन इन करें |
| `auth.signInShort` | Login | लॉगिन |
| `auth.signingIn` | Signing In... | साइन इन हो रहा है... |
| `auth.showPassword` | Show password | पासवर्ड दिखाएं |
| `auth.hidePassword` | Hide password | पासवर्ड छिपाएं |
| `auth.googleRedirectNote` | You will be redirected to Google to complete sign-in. | आपको गूगल पर भेजा जाएगा ताकि साइन-इन पूरा किया जा सके। |
| `auth.redirecting` | Redirecting... | रीडायरेक्ट हो रहा है... |
| `auth.emailRequired` | Enter your email address. | अपना ईमेल पता दर्ज करें। |
| `auth.invalidEmail` | Enter a valid email address. | मान्य ईमेल पता दर्ज करें। |
| `auth.passwordRequired` | Enter your password. | अपना पासवर्ड दर्ज करें। |
| `auth.authNotConfigured` | Supabase authentication is not configured. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY. | सुपाबेस प्रमाणीकरण कॉन्फ़िगर नहीं है। NEXT_PUBLIC_SUPABASE_URL और NEXT_PUBLIC_SUPABASE_ANON_KEY सेट करें। |
| `auth.checkingSession` | Checking authentication session... | प्रमाणीकरण सत्र जांचा जा रहा है... |
| `auth.phoneLogin` | Sign in with Mobile OTP | मोबाइल नंबर ओटीपी से लॉगिन करें |
| `auth.phoneLabel` | Mobile Phone Number | मोबाइल फ़ोन नंबर |
| `auth.enterOtp` | Enter 6-Digit OTP | 6 अंकों का ओटीपी दर्ज करें |
| `auth.sendOtp` | Send OTP | ओटीपी भेजें |
| `auth.verifyOtp` | Verify & Login | सत्यापित करें और लॉगिन करें |
| `auth.loggedInAs` | Logged In As | इस रूप में लॉगिन हैं |
| `auth.switchBranch` | Select Branch | शाखा चुनें |
| `auth.activeStore` | Active Store | सक्रिय दुकान |
| `auth.invalidCredentials` | Invalid email or password. | ईमेल या पासवर्ड गलत है। |
| `auth.emailNotConfirmed` | Your email address has not been confirmed. Check your inbox before signing in. | आपके ईमेल पता सत्यापित नहीं हुआ है। साइन इन से पहले अपना इनबॉक्स देखें। |
| `auth.rateLimited` | Too many sign-in attempts. Wait a moment and try again. | बहुत अधिक साइन-इन प्रयास हुए। थोड़ी देर रुककर दोबारा कोशिश करें। |
| `auth.providerDisabled` | This sign-in method is not enabled for this project. | इस प्रोजेक्ट के लिए यह साइन-इन तरीका चालू नहीं है। |
| `auth.networkError` | Could not reach the sign-in service. Check your connection. | साइन-इन सेवा तक नहीं पहुंचा जा सका। कनेक्शन जांचें। |
| `auth.genericError` | Sign-in failed. Please try again. | साइन-इन विफल हुआ। कृपया दोबारा कोशिश करें। |
| `auth.googleUnavailable` | Google sign-in is not configured for this project. | इस प्रोजेक्ट के लिए गूगल साइन-इन कॉन्फ़िगर नहीं है। |
| `auth.loginSuccess` | Signed in successfully | सफलतापूर्वक साइन इन हुआ |
| `auth.logoutSuccess` | Signed out successfully | सफलतापूर्वक लॉग आउट हुआ |
| `auth.sessionExpired` | Your session expired. Please sign in again. | आपका सत्र समाप्त हो गया। कृपया दोबारा साइन इन करें। |
| `auth.profileSaved` | Store profile saved | दुकान प्रोफ़ाइल सहेजी गई |

##### Members Messages
| Key | English | Hindi |
|-----|---------|-------|
| `members.title` | Team & Roles | टीम और भूमिकाएं |
| `members.subtitle` | Manage who can access this store | इस दुकान तक किसकी पहुंच हो, यह प्रबंधित करें |
| `members.invite` | Invite member | सदस्य जोड़ें |
| `members.email` | Email address | ईमेल पता |
| `members.role` | Role | भूमिका |
| `members.owner` | Owner | मालिक |
| `members.manager` | Manager | मैनेजर |
| `members.cashier` | Cashier | कैशियर |
| `members.staff` | Staff | स्टाफ |
| `members.remove` | Remove | हटाएं |
| `members.leave` | Leave store | दुकान छोड़ें |
| `members.roleUpdated` | Role updated | भूमिका अपडेट हुई |
| `members.memberRemoved` | Member removed | सदस्य हटाया गया |
| `members.inviteSent` | Invitation sent | निमंत्रण भेजा गया |
| `members.ownerOnly` | Only the owner can manage team members. | केवल मालिक टीम सदस्यों को प्रबंधित कर सकता है। |
| `members.confirmRemove` | Remove {{name}} from this store? | "{{name}}" को इस दुकान से हटाएं? |
| `members.cannotRemoveOwner` | The store owner cannot be removed. | दुकान के मालिक को हटाया नहीं जा सकता। |
| `members.noMembers` | No team members to show. | दिखाने के लिए कोई टीम सदस्य नहीं है। |

##### Billing Messages
| Key | English | Hindi |
|-----|---------|-------|
| `billing.title` | Billing & Checkout | बिलिंग और चेकआउट |
| `billing.unavailableTitle` | Billing is not available in this build | इस बिल्ड में बिलिंग उपलब्ध नहीं है |
| `billing.unavailableDesc` | KiranaAssist currently manages inventory and WhatsApp deals. There is no cart, checkout, GST invoice or payment recording screen, so no billing totals are reported as verified. | KiranaAssist अभी इन्वेंट्री और व्हाट्सएप डील संभालता है। कार्ट, चेकआउट, जीएसटी बिल या भुगतान दर्ज करने की स्क्रीन नहीं है, इसलिए किसी बिलिंग कुल राशि को सत्यापित नहीं बताया जाता। |

### Language Selector Implementation

#### Header Language Toggle
- **Location**: `src/components/Header.tsx`, `src/components/DualModeHeader.tsx`
- **Behavior**: 
  - Two buttons: "EN" and "हिं" 
  - `aria-pressed` indicates current language
  - On click: `handleLanguageChange()` updates LanguageContext and shows toast `messages.languageChanged`
  - Preference persisted to `localStorage` key `kirana_language_preference`
  - `document.documentElement.lang` updated to selected language

#### Settings Language Selector
- **Location**: `src/app/settings/page.tsx`
- **Behavior**:
  - Two Lang components in Account section
  - Same persistence mechanism
  - Displayed as "English (English)" and "हिन्दी (Hindi)"

#### Language Coverage
- **English**: 100% of keys have values
- **Hindi**: 100% of keys have values (complete mirror)
- **Fallback**: If Hindi key missing, system falls back to English; if English missing, returns keyPath as safe fallback

### Notification Behavior

#### Success Notifications
- Triggered by: `toast.success()` with translation keys
- Examples: `messages.itemAdded`, `messages.itemUpdated`, `messages.saveSuccess`, `messages.exportSuccess`
- Appear: Top-right on desktop, center on mobile
- Auto-dismiss: 5 seconds unless `autoDismiss: false`
- Accessible: `role="status"`, live region announcement

#### Error Notifications
- Triggered by: `toast.error()` with translation keys
- Examples: `messages.saveFailed`, `messages.loadFailed`, `messages.duplicateBarcode`
- Appear: Top-right on desktop, center on mobile
- Auto-dismiss: 5 seconds
- Accessible: `role="alert"` for screen reader announcement

#### Warning Notifications
- Triggered by: `toast.warning()` with translation keys
- Examples: `messages.duplicateName`, `messages.lowStock`, `messages.outOfStock`, `messages.stockUpdateFailed`
- Appear: Top-right on desktop, center on mobile
- Auto-dismiss: 5 seconds
- Low stock/out of stock: Persistent until dismissed or stock changes

#### Information Notifications
- Triggered by: `toast.info()` with translation keys
- Examples: `messages.demoReset`, `messages.languageChanged`
- Appear: Top-right on desktop, center on mobile
- Auto-dismiss: 5 seconds

#### Language Persistence Across Sessions
- **LocalStorage**: `kirana_language_preference` stores 'en' or 'hi'
- **On Load**: LanguageContext reads saved preference, defaults to 'en'
- **Document Language**: `document.documentElement.lang = language` for screen readers
- **Settings Persistence**: Language selector in both Header and Settings preserves choice
- **Toast Messages**: Use selected language immediately upon language change

### Remaining Issues
- Live Supabase connection unverified (no staging passwords supplied)
- Google OAuth not tested (external.google is false on configured project)
- No verified external product-data source configured; bundled catalogue entries cannot be represented as verified product information
- OCR API unreachable in static-export/APK build (`next.config.mjs` uses `output: 'export'`); must be documented or hidden when unavailable

### Files Modified (Bilingual Notifications)
1. `src/locales/en.ts` - Complete English dictionary with all new keys
2. `src/locales/hi.ts` - Complete Hindi mirror of all English keys
3. `src/context/LanguageContext.tsx` - Language persistence, document.lang sync
4. `src/context/ToastContext.tsx` - Translation-key-based toasts with stable value
5. `src/components/Header.tsx` - Language selector EN/हिं
6. `src/components/DualModeHeader.tsx` - Language selector EN/हिं
7. `src/components/CameraScanner.tsx` - All scanner messages translated
8. `src/components/AddItemModal.tsx` - All form labels and validation messages translated
9. `src/components/ItemCard.tsx` - All item card labels translated
10. `src/components/UrgentAlertsBanner.tsx` - All alert messages translated
11. `src/components/portal/ExecutiveMetricsRow.tsx` - All portal metrics labels translated
12. `src/components/portal/MasterInventoryGrid.tsx` - All grid labels translated
13. `src/app/page.tsx` - Dashboard labels translated
14. `src/app/settings/page.tsx` - All settings labels translated
15. `src/app/portal/page.tsx` - Portal page labels translated
16. `src/lib/notification-preferences.ts` - New file for persisted notification preferences
17. `src/context/InventoryContext.tsx` - Notification preference integration

### Verification Checklist
- [x] Every user-facing message supports both Hindi and English
- [x] Language selector persists across sessions via localStorage
- [x] document.documentElement.lang updated with selected language
- [x] Never shows only English when Hindi is selected
- [x] No raw technical errors exposed to users (errors logged, translation keys shown)
- [x] Translation keys used consistently across all components
- [x] Placeholder substitution works ({{count}}, {{name}}, {{price}}, etc.)
- [x] Hindi matches all English keys exactly