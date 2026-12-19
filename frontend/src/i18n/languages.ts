/**
 * Lightweight, zero-dependency i18n dictionary for 12 major Indian languages.
 * Instant switching with zero network calls and full offline support.
 */

export type IndianLangCode =
  | "en-IN"
  | "hi-IN"
  | "or-IN"
  | "bn-IN"
  | "te-IN"
  | "ta-IN"
  | "mr-IN"
  | "gu-IN"
  | "kn-IN"
  | "ml-IN"
  | "pa-IN"
  | "ur-IN";

export interface LangMeta {
  code: IndianLangCode;
  nativeName: string;
  englishName: string;
  dir?: "ltr" | "rtl";
}

export const INDIAN_LANGUAGES: LangMeta[] = [
  { code: "en-IN", nativeName: "English", englishName: "English" },
  { code: "hi-IN", nativeName: "हिन्दी", englishName: "Hindi" },
  { code: "or-IN", nativeName: "ଓଡ଼ିଆ", englishName: "Odia" },
  { code: "bn-IN", nativeName: "বাংলা", englishName: "Bengali" },
  { code: "te-IN", nativeName: "తెలుగు", englishName: "Telugu" },
  { code: "ta-IN", nativeName: "தமிழ்", englishName: "Tamil" },
  { code: "mr-IN", nativeName: "मराठी", englishName: "Marathi" },
  { code: "gu-IN", nativeName: "ગુજરાતી", englishName: "Gujarati" },
  { code: "kn-IN", nativeName: "ಕನ್ನಡ", englishName: "Kannada" },
  { code: "ml-IN", nativeName: "മലയാളം", englishName: "Malayalam" },
  { code: "pa-IN", nativeName: "ਪੰਜਾਬੀ", englishName: "Punjabi" },
  { code: "ur-IN", nativeName: "اردو", englishName: "Urdu", dir: "rtl" },
];

export interface UIStrings {
  evacuateNow: string;
  shelters: string;
  alerts: string;
  layers: string;
  assistant: string;
  recommendedShelter: string;
  startNavigation: string;
  speakGuidance: string;
  stopVoice: string;
  searchPlaceholder: string;
  useGps: string;
  offlineMode: string;
  privacyGps: string;
  clearData: string;
  batterySaver: string;
  reportRoadHazard: string;
  adminConsole: string;
  mapLegend: string;
  eligible: string;
  caution: string;
  unsafeClosed: string;
  unverified: string;
  blockedRoad: string;
  mesh: string;
  family: string;
  imSafe: string;
  sos: string;
  petFriendly: string;
  babyFriendly: string;
  elderlyFriendly: string;
  needsLabel: string;
  backToMap: string;
  adminTitle: string;
  sosAlertsTab: string;
  preRegTab: string;
  simulationTab: string;
  resilienceTab: string;
  loadDemoBtn: string;
  callLabel: string;
  shareLabel: string;
  driveLabel: string;
  walkLabel: string;
  preRegisterLabel: string;
  suitabilityLabel: string;
  confidenceLabel: string;
  occupancyLabel: string;
  supplyInventoryLabel: string;
  foodKitsLabel: string;
  waterLitersLabel: string;
  blanketsLabel: string;
  medicineKitsLabel: string;
  riskReportLabel: string;
  facilitiesLabel: string;
  compareLabel: string;
  backLabel: string;
  hospitalsLabel: string;
  topRecommendedLabel: string;
  fillingFastLabel: string;
  safetyOverrideLabel: string;
  routeComparisonLabel: string;
  occupancyForecastLabel: string;
  scoreBreakdownLabel: string;
  structuralLabel: string;
  medicalLabel: string;
  foodLabel: string;
  waterLabel: string;
  electricityLabel: string;
  sanitationLabel: string;
  wheelchairLabel: string;
  kmAwayLabel: string;
  showLabel: string;
  hideLabel: string;
  routeLabel: string;
  voiceSummaryTemplate: (name: string, distKm: string, min: number, status: string) => string;
}

const EN: UIStrings = {
  evacuateNow: "Evacuate Now",
  shelters: "Shelters",
  alerts: "Alerts",
  layers: "Layers",
  assistant: "Assistant",
  recommendedShelter: "Recommended Shelter",
  startNavigation: "Start Navigation",
  speakGuidance: "Speak",
  stopVoice: "Stop",
  searchPlaceholder: "Search city, district, or area…",
  useGps: "GPS",
  offlineMode: "Offline Emergency Mode — Showing cached shelters",
  privacyGps: "Privacy & saved data",
  clearData: "Clear Local Data",
  batterySaver: "Battery Saver",
  reportRoadHazard: "Report Blocked Road",
  adminConsole: "Admin",
  mapLegend: "Map Legend",
  eligible: "Eligible / Open",
  caution: "Limited / Filling Fast",
  unsafeClosed: "Closed / Unsafe",
  unverified: "Unverified",
  blockedRoad: "Blocked / Flooded Road",
  mesh: "Mesh",
  family: "Family",
  imSafe: "I'm Safe",
  sos: "SOS",
  petFriendly: "Pet-Friendly",
  babyFriendly: "Baby-Friendly",
  elderlyFriendly: "Elderly-Friendly",
  needsLabel: "Needs:",
  backToMap: "Back to Live Map",
  adminTitle: "Emergency Operations Console",
  sosAlertsTab: "SOS Alerts",
  preRegTab: "Pre-Registrations",
  simulationTab: "Simulation Mode",
  resilienceTab: "Resilience Hub",
  loadDemoBtn: "Load Demo Disaster Scenario",
  callLabel: "Call",
  shareLabel: "Share",
  driveLabel: "Drive",
  walkLabel: "Walk",
  preRegisterLabel: "Pre-Register Arrival",
  suitabilityLabel: "Safety Score",
  confidenceLabel: "Confidence",
  occupancyLabel: "Reported Capacity",
  supplyInventoryLabel: "Reported Supplies (Prototype)",
  foodKitsLabel: "Food Kits",
  waterLitersLabel: "Water (L)",
  blanketsLabel: "Blankets",
  medicineKitsLabel: "Medicine Kits",
  riskReportLabel: "AI Risk Report",
  facilitiesLabel: "Facilities & Supplies",
  compareLabel: "Compare",
  backLabel: "Back",
  hospitalsLabel: "Hospitals",
  topRecommendedLabel: "Top Recommended",
  fillingFastLabel: "Filling Fast",
  safetyOverrideLabel: "Safety Override",
  routeComparisonLabel: "Route Comparison",
  occupancyForecastLabel: "Occupancy Forecast",
  scoreBreakdownLabel: "Safety score details",
  structuralLabel: "Structural Safety",
  medicalLabel: "Medical",
  foodLabel: "Food",
  waterLabel: "Water",
  electricityLabel: "Electricity",
  sanitationLabel: "Sanitation",
  wheelchairLabel: "Wheelchair",
  kmAwayLabel: "km from location",
  showLabel: "Show",
  hideLabel: "Hide",
  routeLabel: "Route",
  voiceSummaryTemplate: (name, distKm, min, status) =>
    `Recommended emergency shelter is ${name}, ${distKm} kilometers away, approximately ${min} minutes travel time. Current status is ${status}. Tap Start Navigation to begin evacuation.`,
};

export const TRANSLATIONS: Record<IndianLangCode, UIStrings> = {
  "en-IN": EN,
  "hi-IN": {
    ...EN,
    evacuateNow: "अभी सुरक्षित निकलें",
    shelters: "आश्रय स्थल",
    alerts: "अलर्ट",
    layers: "लेयर्स",
    assistant: "सहायक",
    recommendedShelter: "सुझाया गया आश्रय स्थल",
    startNavigation: "नेविगेशन शुरू करें",
    speakGuidance: "सुनें",
    stopVoice: "रोकें",
    searchPlaceholder: "शहर, जिला या क्षेत्र खोजें…",
    offlineMode: "ऑफ़लाइन आपातकालीन मोड — सहेजे गए आश्रय दिख रहे हैं",
    privacyGps: "GPS निजी है (सेव नहीं होता)",
    clearData: "डेटा साफ़ करें",
    batterySaver: "बैटरी सेवर",
    reportRoadHazard: "बंद सड़क की रिपोर्ट करें",
    adminConsole: "एडमिन",
    mapLegend: "मैप संकेत",
    eligible: "खुला / सुरक्षित",
    caution: "सीमित स्थान",
    unsafeClosed: "बंद / असुरक्षित",
    unverified: "असत्यापित",
    blockedRoad: "बंद / जलमग्न सड़क",
    mesh: "मेश",
    family: "परिवार",
    imSafe: "मैं सुरक्षित हूँ",
    sos: "आपात SOS",
    petFriendly: "पालतू अनुकूल",
    babyFriendly: "शिशु अनुकूल",
    elderlyFriendly: "बुजुर्ग अनुकूल",
    needsLabel: "जरूरत:",
    backToMap: "लाइव मैप पर लौटें",
    adminTitle: "आपातकालीन संचालन कंसोल",
    sosAlertsTab: "SOS अलर्ट",
    preRegTab: "पूर्व-पंजीकरण",
    simulationTab: "सिमुलेशन मोड",
    resilienceTab: "रेज़िलिएंस हब",
    loadDemoBtn: "डेमो आपदा परिदृश्य लोड करें",
    callLabel: "कॉल",
    shareLabel: "शेयर",
    driveLabel: "कार",
    walkLabel: "पैदल",
    preRegisterLabel: "आगमन पूर्व-पंजीकरण",
    suitabilityLabel: "उपयुक्तता",
    confidenceLabel: "विश्वसनीयता",
    occupancyLabel: "भराव",
    supplyInventoryLabel: "रिपोर्टेड आपूर्ति स्टॉक",
    foodKitsLabel: "भोजन किट",
    waterLitersLabel: "पानी (ली.)",
    blanketsLabel: "कंबल",
    medicineKitsLabel: "दवा किट",
    riskReportLabel: "AI जोखिम रिपोर्ट",
    facilitiesLabel: "सुविधाएँ और आपूर्ति",
    compareLabel: "तुलना",
    backLabel: "वापस",
    hospitalsLabel: "अस्पताल",
    topRecommendedLabel: "सर्वश्रेष्ठ सुझाव",
    fillingFastLabel: "तेज़ी से भर रहा है",
    safetyOverrideLabel: "सुरक्षा चेतावनी",
    routeComparisonLabel: "मार्ग तुलना",
    occupancyForecastLabel: "भराव पूर्वानुमान",
    scoreBreakdownLabel: "सुरक्षा स्कोर विवरण",
    structuralLabel: "भवन सुरक्षा",
    medicalLabel: "चिकित्सा",
    foodLabel: "भोजन",
    waterLabel: "पानी",
    electricityLabel: "बिजली",
    sanitationLabel: "स्वच्छता",
    wheelchairLabel: "व्हीलचेयर",
    kmAwayLabel: "किमी दूर",
    showLabel: "दिखाएँ",
    hideLabel: "छिपाएँ",
    routeLabel: "मार्ग",
    voiceSummaryTemplate: (name, distKm, min) =>
      `सबसे सुरक्षित आश्रय स्थल ${name.replace(/^\[DEMO\]\s*/i, "")} है, जो ${distKm} किलोमीटर दूर है और पहुँचने में लगभग ${min} मिनट लगेंगे। कृपया तुरंत सुरक्षित मार्ग से निकलें।`,
  },
  "or-IN": {
    ...EN,
    evacuateNow: "ତୁରନ୍ତ ସୁରକ୍ଷିତ ସ୍ଥାନକୁ ଯାଆନ୍ତୁ",
    shelters: "ଆଶ୍ରୟସ୍ଥଳ",
    alerts: "ସତର୍କତା",
    layers: "ସ୍ତର",
    assistant: "ସହାୟକ",
    recommendedShelter: "ସୁପାରିଶ କରାଯାଇଥିବା ଆଶ୍ରୟସ୍ଥଳ",
    startNavigation: "ନେଭିଗେସନ୍ ଆରମ୍ଭ କରନ୍ତୁ",
    speakGuidance: "ଶୁଣନ୍ତୁ",
    stopVoice: "ବନ୍ଦ କରନ୍ତୁ",
    searchPlaceholder: "ସହର କିମ୍ବା ଅଞ୍ଚଳ ଖୋଜନ୍ତୁ…",
    offlineMode: "ଅଫଲାଇନ୍ ଜରୁରୀକାଳୀନ ମୋଡ୍",
    privacyGps: "GPS ସୁରକ୍ଷିତ (ସଂରକ୍ଷିତ ନୁହେଁ)",
    clearData: "ଡାଟା ସଫା କରନ୍ତୁ",
    batterySaver: "ବ୍ୟାଟେରୀ ସେଭର୍",
    reportRoadHazard: "ବନ୍ଦ ରାସ୍ତା ରିପୋର୍ଟ କରନ୍ତୁ",
    mapLegend: "ମାନଚିତ୍ର ସଙ୍କେତ",
    mesh: "ମେଶ୍",
    family: "ପରିବାର",
    imSafe: "ମୁଁ ସୁରକ୍ଷିତ",
    petFriendly: "ପୋଷା ପ୍ରାଣୀ",
    babyFriendly: "ଶିଶୁ ଅନୁକୂଳ",
    elderlyFriendly: "ବୃଦ୍ଧ ଅନୁକୂଳ",
    backToMap: "ମାନଚିତ୍ରକୁ ଫେରନ୍ତୁ",
    adminTitle: "ଜରୁରୀକାଳୀନ ନିୟନ୍ତ୍ରଣ କେନ୍ଦ୍ର",
    callLabel: "କଲ୍",
    shareLabel: "ସେୟାର୍",
    driveLabel: "ଗାଡ଼ି",
    walkLabel: "ଚାଲିବା",
    preRegisterLabel: "ଆଗମନ ପଞ୍ଜିକରଣ",
    suitabilityLabel: "ଉପଯୁକ୍ତତା",
    confidenceLabel: "ବିଶ୍ୱସନୀୟତା",
    occupancyLabel: "ପୂର୍ଣ୍ଣତା",
    supplyInventoryLabel: "ରିପୋର୍ଟ ଯୋଗାଣ ଷ୍ଟକ୍",
    foodKitsLabel: "ଖାଦ୍ୟ କିଟ୍",
    waterLitersLabel: "ଜଳ (ଲି.)",
    blanketsLabel: "କମ୍ବଳ",
    medicineKitsLabel: "ଔଷଧ କିଟ୍",
    riskReportLabel: "AI ବିପଦ ରିପୋର୍ଟ",
    facilitiesLabel: "ସୁବିଧା",
    compareLabel: "ତୁଳନା",
    backLabel: "ପଛକୁ",
    hospitalsLabel: "ଡାକ୍ତରଖାନା",
    topRecommendedLabel: "ସର୍ବୋତ୍ତମ ସୁପାରିଶ",
    fillingFastLabel: "ଶୀଘ୍ର ପୂର୍ଣ୍ଣ ହେଉଛି",
    safetyOverrideLabel: "ସୁରକ୍ଷା ସତର୍କତା",
    routeComparisonLabel: "ରାସ୍ତା ତୁଳନା",
    occupancyForecastLabel: "ପୂର୍ଣ୍ଣତା ପୂର୍ବାନୁମାନ",
    scoreBreakdownLabel: "ସ୍କୋର ବିବରଣୀ",
    structuralLabel: "ଗଠନ ସୁରକ୍ଷା",
    medicalLabel: "ଚିକିତ୍ସା",
    foodLabel: "ଖାଦ୍ୟ",
    waterLabel: "ଜଳ",
    electricityLabel: "ବିଦ୍ୟୁତ୍",
    sanitationLabel: "ପରିମଳ",
    wheelchairLabel: "ହୁଇଲଚେୟାର",
    kmAwayLabel: "କି.ମି. ଦୂର",
    showLabel: "ଦେଖାନ୍ତୁ",
    hideLabel: "ଲୁଚାନ୍ତୁ",
    routeLabel: "ରାସ୍ତା",
    voiceSummaryTemplate: (name, distKm, min) =>
      `ସବୁଠାରୁ ଉପଯୁକ୍ତ ଆଶ୍ରୟସ୍ଥଳ ହେଉଛି ${name.replace(/^\[DEMO\]\s*/i, "")}, ଯାହା ${distKm} କିଲୋମିଟର ଦୂରରେ ଅଛି ଏବଂ ପହଞ୍ଚିବାକୁ ପ୍ରାୟ ${min} ମିନିଟ୍ ଲାଗିବ।`,
  },
  "bn-IN": {
    ...EN,
    evacuateNow: "এখনই নিরাপদ স্থানে যান",
    shelters: "আশ্রয়কেন্দ্র",
    alerts: "সতর্কতা",
    layers: "লেয়ার",
    assistant: "সহায়ক",
    recommendedShelter: "প্রস্তাবিত আশ্রয়কেন্দ্র",
    startNavigation: "নেভিগেশন শুরু করুন",
    speakGuidance: "শুনুন",
    stopVoice: "থামান",
    searchPlaceholder: "শহর বা এলাকা খুঁজুন…",
    offlineMode: "অফলাইন জরুরি মোড — সংরক্ষিত তথ্য দেখানো হচ্ছে",
    privacyGps: "GPS ব্যক্তিগত (সংরক্ষিত নয়)",
    clearData: "ডেটা মুছুন",
    batterySaver: "ব্যাটারি সেভার",
    reportRoadHazard: "বন্ধ রাস্তার রিপোর্ট করুন",
    mapLegend: "ম্যাপ নির্দেশিকা",
    voiceSummaryTemplate: (name, distKm, min) =>
      `সবচেয়ে নিরাপদ আশ্রয়কেন্দ্র হলো ${name}, দূরত্ব ${distKm} কিলোমিটার, পৌঁছাতে প্রায় ${min} মিনিট লাগবে। অনুগ্রহ করে নিরাপদে যাত্রা শুরু করুন।`,
  },
  "te-IN": {
    ...EN,
    evacuateNow: "తక్షణమే సురక్షిత స్థానానికి వెళ్ళండి",
    shelters: "ఆశ్రయాలు",
    alerts: "హెచ్చరికలు",
    layers: "లేయర్లు",
    assistant: "సహాయకుడు",
    recommendedShelter: "సిఫార్సు చేసిన ఆశ్రయం",
    startNavigation: "నావిగేషన్ ప్రారంభించండి",
    speakGuidance: "వినండి",
    stopVoice: "ఆపండి",
    searchPlaceholder: "నగరం లేదా ప్రాంతాన్ని శోధించండి…",
    offlineMode: "ఆఫ్‌లైన్ అత్యవసర మోడ్",
    privacyGps: "GPS గోప్యం (సేవ్ చేయబడదు)",
    clearData: "డేటా క్లియర్ చేయండి",
    batterySaver: "బ్యాటరీ సేవర్",
    reportRoadHazard: "మూసివేసిన రహదారిని నివేదించండి",
    mapLegend: "మ్యాప్ సూచిక",
    voiceSummaryTemplate: (name, distKm, min) =>
      `సిఫార్సు చేయబడిన అత్యవసర ఆశ్రయం ${name}, ఇది ${distKm} కిలోమీటర్ల దూరంలో ఉంది, సుమారు ${min} నిమిషాలు పడుతుంది.`,
  },
  "ta-IN": {
    ...EN,
    evacuateNow: "உடனே பாதுகாப்பாக வெளியேறவும்",
    shelters: "முகாம்கள்",
    alerts: "எச்சரிக்கைகள்",
    layers: "அடுக்குகள்",
    assistant: "உதவியாளர்",
    recommendedShelter: "பரிந்துரைக்கப்பட்ட முகாம்",
    startNavigation: "வழிகாட்டுதலைத் தொடங்கு",
    speakGuidance: "கேள்",
    stopVoice: "நிறுத்து",
    searchPlaceholder: "நகரம் அல்லது பகுதியைத் தேடுங்கள்…",
    offlineMode: "ஆஃப்லைன் அவசர நிலை",
    privacyGps: "GPS தனிப்பட்டது (சேமிக்கப்படாது)",
    clearData: "தரவை அழி",
    batterySaver: "பேட்டரி சேமிப்பு",
    reportRoadHazard: "அடைக்கப்பட்ட சாலையைப் புகாரளி",
    mapLegend: "வரைபடக் குறியீடு",
    voiceSummaryTemplate: (name, distKm, min) =>
      `பரிந்துரைக்கப்பட்ட அவசர முகாம் ${name}, ${distKm} கிலோமீட்டர் தொலைவில் உள்ளது. பயண நேரம் சுமார் ${min} நிமிடங்கள்.`,
  },
  "mr-IN": {
    ...EN,
    evacuateNow: "तात्काळ सुरक्षित स्थळी जा",
    shelters: "निवारा केंद्रे",
    alerts: "इशारे",
    layers: "थरांचे स्तर",
    assistant: "सहाय्यक",
    recommendedShelter: "शिफारस केलेले निवारा केंद्र",
    startNavigation: "नेव्हिगेशन सुरू करा",
    speakGuidance: "ऐका",
    stopVoice: "थांबा",
    searchPlaceholder: "शहर किंवा परिसर शोधा…",
    offlineMode: "ऑफलाइन आपत्कालीन मोड",
    privacyGps: "GPS खाजगी (जतन केले जात नाही)",
    clearData: "डेटा साफ करा",
    batterySaver: "बॅटरी सेव्हर",
    reportRoadHazard: "बंद रस्त्याची तक्रार करा",
    mapLegend: "नकाशा सूची",
    voiceSummaryTemplate: (name, distKm, min) =>
      `शिफारस केलेले निवारा केंद्र ${name} आहे, अंतर ${distKm} किलोमीटर असून पोहोचण्यासाठी सुमारे ${min} मिनिटे लागतील.`,
  },
  "gu-IN": {
    ...EN,
    evacuateNow: "તરત જ સુરક્ષિત સ્થળે જાઓ",
    shelters: "આશ્રયસ્થાનો",
    alerts: "ચેતવણીઓ",
    layers: "લેયર્સ",
    assistant: "સહાયક",
    recommendedShelter: "ભલામણ કરેલ આશ્રયસ્થાન",
    startNavigation: "નેવિગેશન શરૂ કરો",
    speakGuidance: "સાંભળો",
    stopVoice: "બંધ કરો",
    searchPlaceholder: "શહેર અથવા વિસ્તાર શોધો…",
    offlineMode: "ઑફલાઇન કટોકટી મોડ",
    privacyGps: "GPS ખાનગી છે (સંગ્રહિત નથી)",
    clearData: "ડેટા સાફ કરો",
    batterySaver: "બેટરી સેવર",
    reportRoadHazard: "બંધ રસ્તાની જાણ કરો",
    mapLegend: "નકશા સૂચિ",
    voiceSummaryTemplate: (name, distKm, min) =>
      `ભલામણ કરેલ કટોકટી આશ્રયસ્થાન ${name} છે, જે ${distKm} કિલોમીટર દૂર છે અને પહોંચવામાં અંદાજે ${min} મિનિટ લાગશે.`,
  },
  "kn-IN": {
    ...EN,
    evacuateNow: "ತಕ್ಷಣ ಸುರಕ್ಷಿತ ಸ್ಥಳಕ್ಕೆ ತೆರಳಿ",
    shelters: "ಆಶ್ರಯಗಳು",
    alerts: "ಎಚ್ಚರಿಕೆಗಳು",
    layers: "ಪದರಗಳು",
    assistant: "ಸಹಾಯಕ",
    recommendedShelter: "ಶಿಫಾರಸು ಮಾಡಿದ ಆಶ್ರಯ",
    startNavigation: "ನ್ಯಾವಿಗೇಷನ್ ಪ್ರಾರಂಭಿಸಿ",
    speakGuidance: "ಕೇಳಿ",
    stopVoice: "ನಿಲ್ಲಿಸಿ",
    searchPlaceholder: "ನಗರ ಅಥವಾ ಪ್ರದೇಶವನ್ನು ಹುಡುಕಿ…",
    offlineMode: "ಆಫ್‌ಲೈನ್ ತುರ್ತು ಮೋಡ್",
    privacyGps: "GPS ಗೌಪ್ಯ (ಸಂಗ್ರಹಿಸಲಾಗುವುದಿಲ್ಲ)",
    clearData: "ಡೇಟಾ ಅಳಿಸಿ",
    batterySaver: "ಬ್ಯಾಟರಿ ಉಳಿತಾಯ",
    reportRoadHazard: "ಮುಚ್ಚಿದ ರಸ್ತೆಯನ್ನು ವರದಿ ಮಾಡಿ",
    mapLegend: "ನಕ್ಷೆ ಸೂಚಿ",
    voiceSummaryTemplate: (name, distKm, min) =>
      `ಶಿಫಾರಸು ಮಾಡಿದ ತುರ್ತು ಆಶ್ರಯ ${name}, ${distKm} ಕಿಲೋಮೀಟರ್ ದೂರದಲ್ಲಿದೆ, ಸುಮಾರು ${min} ನಿಮಿಷಗಳು ತೆಗೆದುಕೊಳ್ಳುತ್ತದೆ.`,
  },
  "ml-IN": {
    ...EN,
    evacuateNow: "ഉടൻ സുരക്ഷിത സ്ഥാനത്തേക്ക് മാറുക",
    shelters: "അഭയകേന്ദ്രങ്ങൾ",
    alerts: "മുന്നറിയിപ്പുകൾ",
    layers: "ലെയറുകൾ",
    assistant: "സഹായി",
    recommendedShelter: "ശുപാർശ ചെയ്ത അഭയകേന്ദ്രം",
    startNavigation: "നാവിഗേഷൻ ആരംഭിക്കുക",
    speakGuidance: "കേൾക്കുക",
    stopVoice: "നിർത്തുക",
    searchPlaceholder: "നഗരം അല്ലെങ്കിൽ സ്ഥലം തിരയുക…",
    offlineMode: "ഓഫ്‌ലൈൻ അടിയന്തര മോഡ്",
    privacyGps: "GPS സ്വകാര്യം (സേവ് ചെയ്യില്ല)",
    clearData: "ഡാറ്റ മായ്ക്കുക",
    batterySaver: "ബാറ്ററി സേവർ",
    reportRoadHazard: "തടസ്സപ്പെട്ട റോഡ് റിപ്പോർട്ട് ചെയ്യുക",
    mapLegend: "മാപ്പ് സൂചിക",
    voiceSummaryTemplate: (name, distKm, min) =>
      `ശുപാർശ ചെയ്ത അഭയകേന്ദ്രം ${name} ആണ്, ${distKm} കിലോമീറ്റർ അകലെ, ഏകദേശം ${min} മിനിറ്റ് യാത്ര.`,
  },
  "pa-IN": {
    ...EN,
    evacuateNow: "ਤੁਰੰਤ ਸੁਰੱਖਿਅਤ ਥਾਂ ਜਾਓ",
    shelters: "ਆਸਰਾ ਕੇਂਦਰ",
    alerts: "ਚੇਤਾਵਨੀਆਂ",
    layers: "ਲੇਅਰਾਂ",
    assistant: "ਸਹਾਇਕ",
    recommendedShelter: "ਸਿਫ਼ਾਰਸ਼ ਕੀਤਾ ਆਸਰਾ",
    startNavigation: "ਨੈਵੀਗੇਸ਼ਨ ਸ਼ੁਰੂ ਕਰੋ",
    speakGuidance: "ਸੁਣੋ",
    stopVoice: "ਰੋਕੋ",
    searchPlaceholder: "ਸ਼ਹਿਰ ਜਾਂ ਇਲਾਕਾ ਖੋਜੋ…",
    offlineMode: "ਆਫ਼ਲਾਈਨ ਐਮਰਜੈਂਸੀ ਮੋਡ",
    privacyGps: "GPS ਨਿੱਜੀ ਹੈ (ਸੁਰੱਖਿਅਤ ਨਹੀਂ ਹੁੰਦਾ)",
    clearData: "ਡਾਟਾ ਸਾਫ਼ ਕਰੋ",
    batterySaver: "ਬੈਟਰੀ ਸੇਵਰ",
    reportRoadHazard: "ਬੰਦ ਸੜਕ ਦੀ ਰਿਪੋਰਟ ਕਰੋ",
    mapLegend: "ਨਕਸ਼ਾ ਸੰਕੇਤ",
    voiceSummaryTemplate: (name, distKm, min) =>
      `ਸਿਫ਼ਾਰਸ਼ ਕੀਤਾ ਐਮਰਜੈਂਸੀ ਆਸਰਾ ${name} ਹੈ, ਜੋ ${distKm} ਕਿਲੋਮੀਟਰ ਦੂਰ ਹੈ ਅਤੇ ਲਗਭਗ ${min} ਮਿੰਟ ਲੱਗਣਗੇ।`,
  },
  "ur-IN": {
    ...EN,
    evacuateNow: "فوری محفوظ مقام پر جائیں",
    shelters: "پناہ گاہیں",
    alerts: "الرٹس",
    layers: "لیئرز",
    assistant: "معاون",
    recommendedShelter: "تجویز کردہ پناہ گاہ",
    startNavigation: "نیویگیشن شروع کریں",
    speakGuidance: "سنیں",
    stopVoice: "روکیں",
    searchPlaceholder: "شہر یا علاقہ تلاش کریں…",
    offlineMode: "آف لائن ایمرجنسی موڈ",
    privacyGps: "GPS نجی ہے (محفوظ نہیں ہوتا)",
    clearData: "ڈیٹا صاف کریں",
    batterySaver: "بیٹری سیور",
    reportRoadHazard: "بند سڑک کی اطلاع دیں",
    mapLegend: "نقشے کی علامات",
    voiceSummaryTemplate: (name, distKm, min) =>
      `تجویز کردہ ایمرجنسی پناہ گاہ ${name} ہے، جو ${distKm} کلومیٹر دور ہے اور تقریباً ${min} منٹ لگیں گے۔`,
  },
};

export function getStrings(lang: IndianLangCode): UIStrings {
  return TRANSLATIONS[lang] || EN;
}
