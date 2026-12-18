// Words for the security gate screen in English, Yorùbá, Hausa and Nigerian Pidgin.
// To correct a translation, change it here; every language falls back to English.

export const GATE_LANGUAGES = [
  { id: 'en', label: 'English', short: 'EN' },
  { id: 'yo', label: 'Yorùbá', short: 'YO' },
  { id: 'ha', label: 'Hausa', short: 'HA' },
  { id: 'pcm', label: 'Pidgin', short: 'PG' }
]

const WORDS = {
  en: {
    online: 'Online', updating: 'Updating…', offline: 'No internet — still works', welcome: 'Welcome',
    in: 'IN', out: 'OUT', walking: 'WALKING', car: 'CAR',
    scan: 'SCAN', camera: 'Camera', type: 'TYPE CODE', typeHint: '6 letters/numbers',
    lastChecks: 'Last checks', noChecks: 'No checks yet.', waiting: 'waiting to upload',
    pointCamera: 'Point the camera at the QR code', check: 'CHECK', checking: 'Checking…',
    letIn: 'LET IN', letOut: 'OK — LET OUT', stop: 'STOP', doNotLetIn: 'Do not let in',
    offlineChecked: 'Checked without internet',
    visitor: 'VISITOR', landlord: 'LANDLORD', tenant: 'TENANT', owner: 'SHOP OWNER', resident: 'RESIDENT',
    people: 'people', visiting: 'Visiting', cars: 'CARS', plateFromHost: 'Plate given by host',
    noCar: 'No car registered. Check the car before opening.',
    scanNext: 'SCAN NEXT', done: 'DONE', language: 'Language',
    cameraRefused: 'Camera permission was refused. Allow the camera for this site in the phone settings, or use TYPE CODE.',
    cameraFailed: 'The camera could not start. Use TYPE CODE instead.',
    say: { letIn: 'Let in', letOut: 'O K. Let out', stop: 'Stop. Do not let in', people: n => `${n} people` },
    reasons: {
      valid: 'Valid resident code', unknown: 'Code not recognised', cancelled: 'Code has been cancelled',
      notApproved: 'Resident record is not approved', visitorCancelled: 'Visitor code was cancelled by the host',
      hostGone: 'Host is no longer an approved resident', leaving: 'Visitor leaving',
      used: 'Single-use visitor code already used', expired: 'Visitor code has expired',
      notYet: 'Visitor code is not valid yet', expected: 'Expected visitor', group: n => `Expected visitors: group of ${n} people`,
      notIrepo: 'This is not an Irepo Estate code'
    }
  },
  yo: {
    online: 'Íntánẹ́ẹ̀tì wà', updating: 'Ó ń ṣàtúnṣe…', offline: 'Kò sí íntánẹ́ẹ̀tì — ó ṣì ń ṣiṣẹ́', welcome: 'Ẹ káàbọ̀',
    in: 'WỌLÉ', out: 'JÁDE', walking: 'ẸSẸ̀', car: 'MỌ́TÒ',
    scan: 'ṢÀYẸ̀WÒ', camera: 'Kámẹ́rà', type: 'TẸ KÓÒDÙ', typeHint: 'Lẹ́tà/nọ́mbà mẹ́fà',
    lastChecks: 'Àyẹ̀wò tó kẹ́yìn', noChecks: 'Kò tíì sí àyẹ̀wò kankan.', waiting: 'ó ń dúró láti ránṣẹ́',
    pointCamera: 'Kọjú kámẹ́rà sí kóòdù QR', check: 'ṢÀYẸ̀WÒ', checking: 'À ń yẹ̀ ẹ́ wò…',
    letIn: 'JẸ́ KÓ WỌLÉ', letOut: 'Ó DÁA — JẸ́ KÓ JÁDE', stop: 'DÚRÓ', doNotLetIn: 'Má jẹ́ kó wọlé',
    offlineChecked: 'A yẹ̀ ẹ́ wò láìsí íntánẹ́ẹ̀tì',
    visitor: 'ÀLEJÒ', landlord: 'ONÍLÉ', tenant: 'AYÁLÉGBÉ', owner: 'ONÍṢỌ́Ọ̀BÙ', resident: 'OLÙGBÉ',
    people: 'ènìyàn', visiting: 'Wá kí', cars: 'MỌ́TÒ', plateFromHost: 'Nọ́mbà tí onílé fún wa',
    noCar: 'Kò sí mọ́tò tí a forúkọ rẹ̀ sílẹ̀. Yẹ mọ́tò náà wò kí o tó ṣí géètì.',
    scanNext: 'ÒMÍRÀN', done: 'Ó TÁN', language: 'Èdè',
    cameraRefused: 'A kò gbà láti lo kámẹ́rà. Gbà á ní ètò fóònù, tàbí lo TẸ KÓÒDÙ.',
    cameraFailed: 'Kámẹ́rà kò ṣí. Lo TẸ KÓÒDÙ.',
    say: { letIn: 'Jẹ́ kó wọlé', letOut: 'Ó dáa. Jẹ́ kó jáde', stop: 'Dúró. Má jẹ́ kó wọlé', people: n => `ènìyàn ${n}` },
    reasons: {
      valid: 'Kóòdù olùgbé tó péye', unknown: 'A kò mọ kóòdù yìí', cancelled: 'Wọ́n ti fagilé kóòdù yìí',
      notApproved: 'A kò tíì fọwọ́ sí olùgbé yìí', visitorCancelled: 'Onílé ti fagilé kóòdù àlejò yìí',
      hostGone: 'Ẹni tí wọ́n wá kí kò sí lórí àkọsílẹ̀ mọ́', leaving: 'Àlejò ń jáde',
      used: 'Wọ́n ti lo kóòdù yìí tán', expired: 'Àkókò kóòdù àlejò yìí ti tán',
      notYet: 'Àkókò kóòdù yìí kò tíì tó', expected: 'A ń retí àlejò yìí', group: n => `A ń retí àlejò: ènìyàn ${n}`,
      notIrepo: 'Èyí kì í ṣe kóòdù Irepo Estate'
    }
  },
  ha: {
    online: 'Akwai intanet', updating: 'Ana sabuntawa…', offline: 'Babu intanet — yana aiki har yanzu', welcome: 'Barka da zuwa',
    in: 'SHIGA', out: 'FITA', walking: 'DA ƘAFA', car: 'MOTA',
    scan: 'DUBA', camera: 'Kyamara', type: 'RUBUTA LAMBA', typeHint: 'Haruffa/lambobi 6',
    lastChecks: 'Bincike na ƙarshe', noChecks: 'Babu bincike tukuna.', waiting: 'yana jiran aikawa',
    pointCamera: 'Nuna kyamara ga lambar QR', check: 'DUBA', checking: 'Ana dubawa…',
    letIn: 'BARI YA SHIGA', letOut: 'TO — BARI YA FITA', stop: 'TSAYA', doNotLetIn: 'Kada ka bari ya shiga',
    offlineChecked: 'An duba ba tare da intanet ba',
    visitor: 'BAƘO', landlord: 'MAI GIDA', tenant: 'ƊAN HAYA', owner: 'MAI SHAGO', resident: 'MAZAUNI',
    people: 'mutane', visiting: 'Ya zo wurin', cars: 'MOTOCI', plateFromHost: 'Lambar da mai gida ya bayar',
    noCar: 'Ba a yi rajistar mota ba. Duba motar kafin ka buɗe.',
    scanNext: 'NA GABA', done: 'AN GAMA', language: 'Harshe',
    cameraRefused: 'An hana kyamara. Ba da izini a saitin waya, ko ka yi amfani da RUBUTA LAMBA.',
    cameraFailed: 'Kyamara ba ta buɗe ba. Yi amfani da RUBUTA LAMBA.',
    say: { letIn: 'Bari ya shiga', letOut: 'To. Bari ya fita', stop: 'Tsaya. Kada ka bari ya shiga', people: n => `mutane ${n}` },
    reasons: {
      valid: 'Lambar mazauni ingantacciya ce', unknown: 'Ba a gane wannan lambar ba', cancelled: 'An soke wannan lambar',
      notApproved: 'Ba a amince da wannan mazaunin ba tukuna', visitorCancelled: 'Mai gida ya soke lambar baƙon',
      hostGone: 'Mai gidan ba ya cikin rajista yanzu', leaving: 'Baƙo yana fita',
      used: 'An riga an yi amfani da wannan lambar', expired: 'Lokacin lambar baƙon ya ƙare',
      notYet: 'Lokacin lambar bai yi ba tukuna', expected: 'Ana jiran wannan baƙon', group: n => `Ana jiran baƙi: mutane ${n}`,
      notIrepo: 'Wannan ba lambar Irepo Estate ba ce'
    }
  },
  pcm: {
    online: 'Network dey', updating: 'E dey update…', offline: 'Network no dey — e still dey work', welcome: 'Welcome',
    in: 'ENTER', out: 'COMOT', walking: 'WAKA', car: 'MOTO',
    scan: 'SCAN', camera: 'Camera', type: 'TYPE CODE', typeHint: '6 letter/number',
    lastChecks: 'Last checks', noChecks: 'No check yet.', waiting: 'e dey wait to send',
    pointCamera: 'Point camera for the QR code', check: 'CHECK AM', checking: 'We dey check…',
    letIn: 'MAKE E ENTER', letOut: 'E DEY OK — MAKE E COMOT', stop: 'STOP', doNotLetIn: 'No let am enter',
    offlineChecked: 'We check am without network',
    visitor: 'VISITOR', landlord: 'LANDLORD', tenant: 'TENANT', owner: 'SHOP OWNER', resident: 'RESIDENT',
    people: 'people', visiting: 'E come see', cars: 'MOTO', plateFromHost: 'Plate number wey host give',
    noCar: 'Dem no register any moto. Check the moto before you open gate.',
    scanNext: 'ANOTHER ONE', done: 'FINISH', language: 'Language',
    cameraRefused: 'Camera permission no gree. Allow camera for phone settings, or use TYPE CODE.',
    cameraFailed: 'Camera no gree open. Use TYPE CODE.',
    say: { letIn: 'Make e enter', letOut: 'E dey okay. Make e comot', stop: 'Stop. No let am enter', people: n => `${n} people` },
    reasons: {
      valid: 'Correct resident code', unknown: 'We no know this code', cancelled: 'Dem don cancel this code',
      notApproved: 'Dem never approve this resident', visitorCancelled: 'Host don cancel this visitor code',
      hostGone: 'The host no dey approved again', leaving: 'Visitor dey comot',
      used: 'Dem don use this code finish', expired: 'This visitor code don expire',
      notYet: 'The time for this code never reach', expected: 'We dey expect this visitor', group: n => `We dey expect ${n} visitors`,
      notIrepo: 'This no be Irepo Estate code'
    }
  }
}

export function gateWords(language) {
  const base = WORDS.en
  const chosen = WORDS[language] || base
  return {
    ...base,
    ...chosen,
    say: { ...base.say, ...chosen.say },
    reasons: { ...base.reasons, ...chosen.reasons }
  }
}

// The server and the offline list give reasons in English; show them in the chosen language.
export function translateReason(reason, words) {
  const text = String(reason || '')
  const group = text.match(/group of (\d+) people/i)
  if (group) return words.reasons.group(Number(group[1]))
  const map = [
    [/^Valid resident code/i, 'valid'],
    [/^Code not recognised/i, 'unknown'],
    [/^Code has been cancelled/i, 'cancelled'],
    [/^Resident record is not approved/i, 'notApproved'],
    [/^Visitor code was cancelled/i, 'visitorCancelled'],
    [/^Host is no longer/i, 'hostGone'],
    [/^Visitor leaving/i, 'leaving'],
    [/already used/i, 'used'],
    [/has expired/i, 'expired'],
    [/not valid yet/i, 'notYet'],
    [/^Expected visitor/i, 'expected'],
    [/not an Irepo Estate code/i, 'notIrepo']
  ]
  const found = map.find(([pattern]) => pattern.test(text))
  return found ? words.reasons[found[1]] : text
}

// Speech: use a voice for the language when the phone has one. Phones rarely have
// Yorùbá or Hausa voices, so those fall back to the English words.
export function speakFor(language, key, people) {
  const words = gateWords(language)
  const english = gateWords('en')
  const voices = window.speechSynthesis?.getVoices?.() || []
  const langCode = { en: 'en', yo: 'yo', ha: 'ha', pcm: 'en' }[language] || 'en'
  const voice = voices.find(v => v.lang?.toLowerCase().startsWith(langCode))
    || (language === 'pcm' ? voices.find(v => /en-NG/i.test(v.lang)) : null)
  const useOwn = language === 'en' || language === 'pcm' || Boolean(voice && langCode !== 'en')
  const source = useOwn ? words : english
  const peoplePart = people > 1 ? `. ${source.say.people(people)}` : ''
  const text = key === 'letIn' ? source.say.letIn + peoplePart : source.say[key]
  const nigerianEnglish = voices.find(v => /en-NG/i.test(v.lang))
  return { text, voice: useOwn ? (voice || nigerianEnglish || null) : (nigerianEnglish || null) }
}
