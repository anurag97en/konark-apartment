import { read, store, bus } from './lib.js';
/* The guard's screens can be read in Hindi. */
const HI = {
  Gate: 'गेट', Cameras: 'कैमरे', History: 'पुरानी एंट्री', More: 'और',
  'Which flat?': 'किस फ्लैट में जाना है?', 'Front, 2 BHK': 'आगे, 2 BHK', 'Back, 1 BHK': 'पीछे, 1 BHK', Parking: 'पार्किंग', 'Floor 1': 'पहली मंज़िल', 'Floor 2': 'दूसरी मंज़िल', 'Floor 3': 'तीसरी मंज़िल', 'Enter a code': 'कोड डालें',
  'Waiting for an answer': 'जवाब का इंतज़ार', 'Inside now': 'अभी अंदर', 'Expected today': 'आज आने वाले', 'No one is waiting.': 'कोई इंतज़ार में नहीं है।', 'No visitors are inside.': 'अभी कोई अंदर नहीं है।',
  Visitor: 'आने वाला', "Visitor's name": 'आने वाले का नाम', 'Mobile number, if any': 'मोबाइल नंबर (अगर हो)', 'Vehicle number, if any': 'गाड़ी नंबर (अगर हो)', 'Take a photo': 'फोटो लें',
  'Why are they here?': 'किस काम से आए हैं?', Guest: 'मेहमान', Delivery: 'डिलीवरी', Cab: 'कैब', Helper: 'घर का काम', Repair: 'मरम्मत', Other: 'अन्य',
  'Ask the flat': 'फ्लैट से पूछें', 'Asked the flat': 'फ्लैट से पूछा गया', 'No one in this flat has the app. The secretary was asked.': 'इस फ्लैट में ऐप नहीं है। सेक्रेटरी से पूछा गया है।',
  'Asking the flat': 'फ्लैट से पूछ रहे हैं', 'Allowed. Open the gate.': 'हाँ, अंदर आने दें', 'Not allowed.': 'अंदर न आने दें', 'Let in': 'अंदर भेजा', 'Went out': 'बाहर गया', 'They left': 'चला गया',
  Call: 'फोन करें', 'They said yes': 'हाँ कहा', 'They said no': 'मना किया', 'No answer in the app? Call the flat.': 'ऐप पर जवाब नहीं? फ्लैट को फोन करें।',
  '6-digit code': '6 अंकों का कोड', 'Check and let in': 'जाँचें और अंदर भेजें', 'Ask the visitor for the code the flat sent them.': 'मेहमान से वह कोड पूछें जो फ्लैट ने भेजा है।', Language: 'भाषा', Flat: 'फ्लैट',
};
let lang = read('lang') ?? 'en';
export const language = () => lang;
export const setLanguage = (l) => { lang = l; store('lang', l); bus.emit('route'); bus.emit('lang'); };
export const tr = (s) => (lang === 'hi' ? HI[s] ?? s : s);
