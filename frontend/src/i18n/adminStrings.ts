import type { IndianLangCode } from "./languages";

export interface AdminStrings {
  signOut: string;
  signInTitle: string;
  signInSub: string;
  email: string;
  password: string;
  signInBtn: string;
  tabSos: string;
  tabRegistrations: string;
  tabShelters: string;
  tabAdd: string;
  tabHazards: string;
  tabSimulation: string;
  tabCommunity: string;
  tabSources: string;
  tabAudit: string;
  addNewShelter: string;
  shelterName: string;
  location: string;
  searchPlace: string;
  pinOnMap: string;
  totalCapacity: string;
  shelterType: string;
  verificationStatus: string;
  createShelter: string;
  bulkImport: string;
  selectFile: string;
  reportRoadClosure: string;
  roadName: string;
  status: string;
  hazardType: string;
  publishRoadClosure: string;
  publishHazardZone: string;
  alertTitle: string;
  disasterType: string;
  severity: string;
  areaRadius: string;
  publishHazardBtn: string;
  citizenReportsTitle: string;
  noCitizenReports: string;
  offlineReports: string;
  familyCheckIns: string;
  safeCheckIns: string;
  manageShelters: string;
  liveRegistrations: string;
  externalSources: string;
  auditTrail: string;
}

const EN_ADMIN: AdminStrings = {
  signOut: "Sign Out",
  signInTitle: "Authorised Personnel Sign In",
  signInSub: "Sign in with an administrator, verifier, or field operator account to manage shelters and alerts.",
  email: "Email",
  password: "Password",
  signInBtn: "Sign In",
  tabSos: "SOS Alerts",
  tabRegistrations: "Pre-Registrations",
  tabShelters: "Shelters",
  tabAdd: "Add / Import Shelters",
  tabHazards: "Road Closures & Hazards",
  tabSimulation: "Simulation Mode",
  tabCommunity: "Community Updates",
  tabSources: "Data Sources",
  tabAudit: "Audit Trail",
  addNewShelter: "Add New Shelter",
  shelterName: "Shelter Name",
  location: "Shelter Location",
  searchPlace: "Search street, area, or city...",
  pinOnMap: "Pin on Map",
  totalCapacity: "Total Capacity",
  shelterType: "Shelter Type",
  verificationStatus: "Verification Status",
  createShelter: "Create Shelter",
  bulkImport: "Bulk Import Official Register (CSV / GeoJSON)",
  selectFile: "Select CSV or GeoJSON File",
  reportRoadClosure: "Block a Road / Report Hazard",
  roadName: "Road / Street Name",
  status: "Road Status",
  hazardType: "Hazard Type",
  publishRoadClosure: "Block Road & Reroute Traffic",
  publishHazardZone: "Publish Disaster Hazard Zone",
  alertTitle: "Alert Title",
  disasterType: "Disaster Type",
  severity: "Severity",
  areaRadius: "Affected Area Size",
  publishHazardBtn: "Publish Hazard & Update Scores",
  citizenReportsTitle: "Citizen Field Reports",
  noCitizenReports: "No pending citizen field reports.",
  offlineReports: "Offline Reports",
  familyCheckIns: "Family Check-Ins",
  safeCheckIns: "\"I'm Safe\" Check-Ins",
  manageShelters: "Manage Shelters & Live Status",
  liveRegistrations: "Live Visitor Pre-Registrations",
  externalSources: "External Data Providers & Freshness",
  auditTrail: "Administrative Activity Log",
};

const ADMIN_I18N: Partial<Record<IndianLangCode, Partial<AdminStrings>>> = {
  "hi-IN": {
    signOut: "साइन आउट",
    signInTitle: "अधिकृत अधिकारी लॉगिन",
    signInSub: "आश्रयों और आपदा अलर्ट को प्रबंधित करने के लिए एडमिन या ऑपरेटर खाते से साइन इन करें।",
    email: "ईमेल",
    password: "पासवर्ड",
    signInBtn: "साइन इन करें",
    tabSos: "SOS अलर्ट",
    tabRegistrations: "पूर्व-पंजीकरण",
    tabShelters: "आश्रय स्थल",
    tabAdd: "आश्रय जोड़ें / आयात",
    tabHazards: "सड़क बंद व आपदा अलर्ट",
    tabSimulation: "सिमुलेशन मोड",
    tabCommunity: "समुदाय अपडेट",
    tabSources: "डेटा स्रोत",
    tabAudit: "ऑडिट लॉग",
    addNewShelter: "नया आश्रय जोड़ें",
    shelterName: "आश्रय का नाम",
    location: "आश्रय का स्थान",
    searchPlace: "सड़क, क्षेत्र या शहर खोजें...",
    pinOnMap: "मैप पर पिन करें",
    totalCapacity: "कुल क्षमता",
    shelterType: "आश्रय का प्रकार",
    verificationStatus: "सत्यापन स्थिति",
    createShelter: "आश्रय जोड़ें",
    bulkImport: "आधिकारिक सूची आयात करें (CSV / GeoJSON)",
    selectFile: "CSV या GeoJSON फ़ाइल चुनें",
    reportRoadClosure: "सड़क बंद / खतरा रिपोर्ट करें",
    roadName: "सड़क का नाम",
    status: "सड़क की स्थिति",
    hazardType: "खतरे का प्रकार",
    publishRoadClosure: "सड़क बंद करें व रूट बदलें",
    publishHazardZone: "आपदा क्षेत्र प्रकाशित करें",
    alertTitle: "अलर्ट शीर्षक",
    disasterType: "आपदा का प्रकार",
    severity: "गंभीरता",
    areaRadius: "प्रभावित क्षेत्र का आकार",
    publishHazardBtn: "खतरा प्रकाशित करें व स्कोर अपडेट करें",
    citizenReportsTitle: "नागरिक फील्ड रिपोर्ट",
    noCitizenReports: "कोई लंबित नागरिक रिपोर्ट नहीं है।",
    offlineReports: "ऑफ़लाइन रिपोर्ट",
    familyCheckIns: "परिवार चेक-इन",
    safeCheckIns: "\"मैं सुरक्षित हूँ\" संदेश",
    manageShelters: "आश्रय व लाइव स्थिति प्रबंधन",
    liveRegistrations: "लाइव आगंतुक पंजीकरण",
    externalSources: "बाहरी डेटा प्रदाता व ताज़गी",
    auditTrail: "प्रशासनिक गतिविधि लॉग",
  },
  "or-IN": {
    signOut: "ସାଇନ୍ ଆଉଟ୍",
    signInTitle: "ଅଧିକୃତ ଅଧିକାରୀ ଲଗଇନ୍",
    tabSos: "SOS ସତର୍କତା",
    tabRegistrations: "ପୂର୍ବ-ପଞ୍ଜୀକରଣ",
    tabShelters: "ଆଶ୍ରୟସ୍ଥଳ",
    tabAdd: "ଆଶ୍ରୟ ଯୋଡ଼ନ୍ତୁ",
    tabHazards: "ରାସ୍ତା ବନ୍ଦ ଓ ବିପଦ",
    tabSimulation: "ସିମୁଲେସନ୍",
    tabCommunity: "ସମ୍ପ୍ରଦାୟ ଅପଡେଟ୍",
    tabSources: "ଡାଟା ଉତ୍ସ",
    tabAudit: "ଅଡିଟ୍ ଲଗ୍",
    addNewShelter: "ନୂଆ ଆଶ୍ରୟସ୍ଥଳ ଯୋଡ଼ନ୍ତୁ",
    shelterName: "ଆଶ୍ରୟସ୍ଥଳ ନାମ",
    location: "ସ୍ଥାନ",
    pinOnMap: "ମ୍ୟାପ୍ ରେ ପିନ୍ କରନ୍ତୁ",
    createShelter: "ଆଶ୍ରୟ ଯୋଡ଼ନ୍ତୁ",
    offlineReports: "ଅଫଲାଇନ୍ ରିପୋର୍ଟ",
    familyCheckIns: "ପରିବାର ଚେକ୍-ଇନ୍",
    safeCheckIns: "\"ମୁଁ ସୁରକ୍ଷିତ\" ବାର୍ତ୍ତା",
  },
  "bn-IN": {
    signOut: "সাইন আউট",
    signInTitle: "অনুমোদিত কর্মকর্তা লগইন",
    tabSos: "SOS সতর্কতা",
    tabRegistrations: "আগাম নিবন্ধন",
    tabShelters: "আশ্রয়কেন্দ্র",
    tabAdd: "আশ্রয় যোগ করুন",
    tabHazards: "রাস্তা বন্ধ ও বিপদ",
    tabSimulation: "সিমুলেশন",
    tabCommunity: "কমিউনিটি আপডেট",
    tabSources: "ডেটা উৎস",
    tabAudit: "অডিট লগ",
    addNewShelter: "নতুন আশ্রয়কেন্দ্র যোগ করুন",
    pinOnMap: "ম্যাপে পিন করুন",
    createShelter: "আশ্রয় তৈরি করুন",
    offlineReports: "অফলাইন রিপোর্ট",
    familyCheckIns: "পরিবার চেক-ইন",
    safeCheckIns: "\"আমি নিরাপদ\" বার্তা",
  },
  "ta-IN": {
    signOut: "வெளியேறு",
    signInTitle: "அதிகாரப்பூர்வ உள்நுழைவு",
    tabSos: "SOS எச்சரிக்கைகள்",
    tabRegistrations: "முன்பதிவுகள்",
    tabShelters: "முகாம்கள்",
    tabAdd: "முகாம் சேர்க்க",
    tabHazards: "சாலை மூடல் & ஆபத்து",
    tabSimulation: "உருவகப்படுத்துதல்",
    tabCommunity: "சமூக புதுப்பிப்புகள்",
    tabSources: "தரவு மூலங்கள்",
    tabAudit: "தணிக்கை பதிவு",
    pinOnMap: "வரைபடத்தில் குறிக்கவும்",
    offlineReports: "ஆஃப்லைன் அறிக்கைகள்",
    familyCheckIns: "குடும்ப தகவல்",
    safeCheckIns: "\"நான் பாதுகாப்பாக உள்ளேன்\"",
  },
  "te-IN": {
    signOut: "సైన్ అవుట్",
    signInTitle: "అధికారిక లాగిన్",
    tabSos: "SOS హెచ్చరికలు",
    tabRegistrations: "ముందస్తు నమోదులు",
    tabShelters: "ఆశ్రయాలు",
    tabAdd: "ఆశ్రయం జోడించండి",
    tabHazards: "రోడ్డు మూసివేత & ప్రమాదాలు",
    tabSimulation: "సిమ్యులేషన్",
    tabCommunity: "కమ్యూనిటీ అప్‌డేట్‌లు",
    tabSources: "డేటా వనరులు",
    tabAudit: "ఆడిట్ లాగ్",
    pinOnMap: "మ్యాప్‌లో పిన్ చేయండి",
    offlineReports: "ఆఫ్‌లైన్ నివేదికలు",
    familyCheckIns: "కుటుంబ చెక్-ఇన్‌లు",
    safeCheckIns: "\"నేను సురక్షితంగా ఉన్నాను\"",
  },
  "mr-IN": {
    signOut: "साइन आउट",
    signInTitle: "अधिकृत अधिकारी लॉगिन",
    tabSos: "SOS इशारे",
    tabRegistrations: "पूर्व-नोंदणी",
    tabShelters: "निवारा केंद्रे",
    tabAdd: "निवारा जोडा",
    tabHazards: "रस्ता बंद व धोका",
    tabSimulation: "सिम्युलेशन",
    tabCommunity: "समुदाय अद्यतने",
    tabSources: "डेटा स्रोत",
    tabAudit: "ऑडिट नोंद",
    pinOnMap: "नकाशावर पिन करा",
    offlineReports: "ऑफलाइन अहवाल",
    familyCheckIns: "कुटुंब चेक-इन",
    safeCheckIns: "\"मी सुरक्षित आहे\" संदेश",
  },
  "gu-IN": {
    signOut: "સાઇન આઉટ",
    signInTitle: "અધિકૃત લૉગિન",
    tabSos: "SOS એલર્ટ",
    tabRegistrations: "પૂર્વ-નોંધણી",
    tabShelters: "આશ્રયસ્થાનો",
    tabAdd: "આશ્રય ઉમેરો",
    tabHazards: "રસ્તો બંધ અને જોખમ",
    tabSimulation: "સિમ્યુલેશન",
    tabCommunity: "સમુદાય અપડેટ્સ",
    tabSources: "ડેટા સ્ત્રોતો",
    tabAudit: "ઑડિટ લૉગ",
    pinOnMap: "નકશા પર પિન કરો",
    offlineReports: "ઑફલાઇન રિપોર્ટ્સ",
    familyCheckIns: "પરિવાર ચેક-ઇન",
    safeCheckIns: "\"હું સુરક્ષિત છું\" સંદેશા",
  },
  "kn-IN": {
    signOut: "ಸೈನ್ ಔಟ್",
    signInTitle: "ಅಧಿಕೃತ ಲಾಗಿನ್",
    tabSos: "SOS ಎಚ್ಚರಿಕೆಗಳು",
    tabRegistrations: "ಮುಂಗಡ ನೋಂದಣಿ",
    tabShelters: "ಆಶ್ರಯ ತಾಣಗಳು",
    tabAdd: "ಆಶ್ರಯ ಸೇರಿಸಿ",
    tabHazards: "ರಸ್ತೆ ಬಂದ್ & ಅಪಾಯ",
    tabSimulation: "ಸಿಮ್ಯುಲೇಶನ್",
    tabCommunity: "ಸಮುದಾಯ ಅಪ್‌ಡೇಟ್‌ಗಳು",
    tabSources: "ಡೇಟಾ ಮೂಲಗಳು",
    tabAudit: "ಆಡಿಟ್ ಲಾಗ್",
    pinOnMap: "ನಕ್ಷೆಯಲ್ಲಿ ಪಿನ್ ಮಾಡಿ",
  },
  "ml-IN": {
    signOut: "സൈൻ ഔട്ട്",
    signInTitle: "ഔദ്യോഗിക ലോഗിൻ",
    tabSos: "SOS അലേർട്ടുകൾ",
    tabRegistrations: "മുൻകൂർ രജിസ്ട്രേഷൻ",
    tabShelters: "ക്യാമ്പുകൾ",
    tabAdd: "ക്യാമ്പ് ചേർക്കുക",
    tabHazards: "റോഡ് അടയ്ക്കൽ & അപകടം",
    tabSimulation: "സിമുലേഷൻ",
    tabCommunity: "കമ്മ്യൂണിറ്റി അപ്ഡേറ്റുകൾ",
    tabSources: "ഡാറ്റാ ഉറവിടങ്ങൾ",
    tabAudit: "ഓഡിറ്റ് ലോഗ്",
    pinOnMap: "മാപ്പിൽ പിൻ ചെയ്യുക",
  },
  "pa-IN": {
    signOut: "ਸਾਈਨ ਆਊਟ",
    signInTitle: "ਅਧਿਕਾਰਤ ਲਾਗਇਨ",
    tabSos: "SOS ਅਲਰਟ",
    tabRegistrations: "ਪਹਿਲਾਂ ਰਜਿਸਟ੍ਰੇਸ਼ਨ",
    tabShelters: "ਸ਼ੈਲਟਰ",
    tabAdd: "ਸ਼ੈਲਟਰ ਸ਼ਾਮਲ ਕਰੋ",
    tabHazards: "ਸੜਕ ਬੰਦ ਅਤੇ ਖਤਰਾ",
    tabSimulation: "ਸਿਮੂਲੇਸ਼ਨ",
    tabCommunity: "ਕਮਿਊਨਿਟੀ ਅਪਡੇਟਸ",
    tabSources: "ਡਾਟਾ ਸਰੋਤ",
    tabAudit: "ਆਡਿਟ ਲਾਗ",
    pinOnMap: "ਨਕਸ਼ੇ 'ਤੇ ਪਿੰਨ ਕਰੋ",
  },
  "ur-IN": {
    signOut: "سائن آؤٹ",
    signInTitle: "مجاز لاگ ان",
    tabSos: "SOS الرٹس",
    tabRegistrations: "پیشگی رجسٹریشن",
    tabShelters: "پناہ گاہیں",
    tabAdd: "پناہ گاہ شامل کریں",
    tabHazards: "بند سڑکیں اور خطرات",
    tabSimulation: "سمولیشن",
    tabCommunity: "کمیونٹی اپڈیٹس",
    tabSources: "ڈیٹا ذرائع",
    tabAudit: "آڈٹ لاگ",
    pinOnMap: "نقشے پر پن کریں",
  },
};

export function getAdminStrings(lang: IndianLangCode): AdminStrings {
  return { ...EN_ADMIN, ...(ADMIN_I18N[lang] || {}) };
}
