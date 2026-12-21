import { FONT_OPTIONS } from './shared'
import type { FieldDef, TemplateGroup } from './types'

/**
 * Both starter templates offer the same fields, so a couple can switch
 * template without losing anything they typed. Only the visual treatment
 * differs.
 */

export const GROUPS: TemplateGroup[] = [
  { id: 'couple', label: 'The couple' },
  { id: 'families', label: 'Families', help: 'Shown as the formal invitation line' },
  { id: 'event', label: 'Date and venue' },
  { id: 'faith', label: 'Faith', help: 'Optional. Verses come from a reviewed list' },
  { id: 'story', label: 'Your story' },
  { id: 'photos', label: 'Photos' },
  { id: 'details', label: 'Details for guests' },
  { id: 'contacts', label: 'Who guests can call', help: 'Shown with a copy button beside each number' },
  { id: 'faq', label: 'Questions guests ask' },
  { id: 'settings', label: 'Settings' },
]

/**
 * Verses are chosen from this list, never typed freely and never generated.
 * Each carries its text, a translation where the original is not English, and
 * its source. The whole entry is stored with the site at publish, so editing
 * this list can never change a site that is already live.
 *
 * Qur'anic text here is PENDING REVIEW by someone qualified before launch.
 * Bible text is King James Version, which is public domain — modern
 * translations are copyrighted and would need a licence.
 */
export const VERSES = [
  {
    value: 'ar-rum-30-21',
    tradition: 'muslim',
    label: 'Surah Ar-Rum 30:21 \u2014 comfort, compassion and mercy',
    text:
      '\u0648\u064e\u0645\u0650\u0646\u0652 \u0621\u064e\u0627\u064a\u064e\u0640\u0670\u062a\u0650\u0647\u0650\u06e6\u0653 \u0623\u064e\u0646\u0652 \u062e\u064e\u0644\u064e\u0642\u064e \u0644\u064e\u0643\u064f\u0645 \u0645\u0650\u0651\u0646\u0652 \u0623\u064e\u0646\u0641\u064f\u0633\u0650\u0643\u064f\u0645\u0652 \u0623\u064e\u0632\u0652\u0648\u064e\u0670\u062c\u064b\u0627 \u0644\u0650\u0651\u062a\u064e\u0633\u0652\u0643\u064f\u0646\u064f\u0648\u0653\u0627\u06df \u0625\u0650\u0644\u064e\u064a\u0652\u0647\u064e\u0627 \u0648\u064e\u062c\u064e\u0639\u064e\u0644\u064e \u0628\u064e\u064a\u0652\u0646\u064e\u0643\u064f\u0645 \u0645\u064e\u0651\u0648\u064e\u062f\u064e\u0651\u0629\u064b \u0648\u064e\u0631\u064e\u062d\u0652\u0645\u064e\u0629\u064b \u06da \u0625\u0650\u0646\u064e\u0651 \u0641\u0650\u0649 \u0630\u064e\u0670\u0644\u0650\u0643\u064e \u0644\u064e\u0640\u064e\u0654\u0627\u064a\u064e\u0640\u0670\u062a\u064d \u0644\u0650\u0651\u0642\u064e\u0648\u0652\u0645\u064d \u064a\u064e\u062a\u064e\u0641\u064e\u0643\u064e\u0651\u0631\u064f\u0648\u0646\u064e',
    translation:
      'And one of His signs is that He created for you spouses from among yourselves so that you may find comfort in them. And He has placed between you compassion and mercy. Surely in this are signs for people who reflect.',
    source: 'Surah Ar-Rum \u00b7 30:21 \u00b7 The Clear Quran',
  },
  {
    value: 'al-furqan-25-74',
    tradition: 'muslim',
    label: 'Surah Al-Furqan 25:74 \u2014 the joy of our hearts',
    text:
      '\u0648\u064e\u0671\u0644\u064e\u0651\u0630\u0650\u064a\u0646\u064e \u064a\u064e\u0642\u064f\u0648\u0644\u064f\u0648\u0646\u064e \u0631\u064e\u0628\u064e\u0651\u0646\u064e\u0627 \u0647\u064e\u0628\u0652 \u0644\u064e\u0646\u064e\u0627 \u0645\u0650\u0646\u0652 \u0623\u064e\u0632\u0652\u0648\u064e\u0670\u062c\u0650\u0646\u064e\u0627 \u0648\u064e\u0630\u064f\u0631\u0650\u0651\u064a\u064e\u0651\u0640\u0670\u062a\u0650\u0646\u064e\u0627 \u0642\u064f\u0631\u064e\u0651\u0629\u064e \u0623\u064e\u0639\u0652\u064a\u064f\u0646\u064d \u0648\u064e\u0671\u062c\u0652\u0639\u064e\u0644\u0652\u0646\u064e\u0627 \u0644\u0650\u0644\u0652\u0645\u064f\u062a\u064e\u0651\u0642\u0650\u064a\u0646\u064e \u0625\u0650\u0645\u064e\u0627\u0645\u064b\u0627',
    translation:
      '\u02f9They are\u02fa those who pray, \u201cOur Lord! Bless us with \u02f9pious\u02fa spouses and offspring who will be the joy of our hearts, and make us models for the righteous.\u201d',
    source: 'Surah Al-Furqan \u00b7 25:74 \u00b7 The Clear Quran',
  },
] as const

/**
 * Boarding-pass only. Theme labels, not facts about the wedding — flight,
 * gate and class mean nothing on an editorial page. Every one is optional;
 * the renderer falls back to a sensible default so an untouched pass still
 * reads correctly.
 */
export const JOURNEY_GROUP: TemplateGroup = {
  id: 'journey',
  label: 'The boarding pass',
  help: 'Wording on the pass itself. Leave anything blank and a default is used.',
}

export const BOARDING_FIELDS: FieldDef[] = [
  { key: 'airline', label: 'Airline name', group: 'journey', type: 'text', maxLength: 40, placeholder: 'A & A Airways' },
  { key: 'flightCode', label: 'Flight number', group: 'journey', type: 'text', maxLength: 12, placeholder: 'AA 0512' },
  { key: 'originCode', label: 'From, as a code', group: 'journey', type: 'text', maxLength: 4, placeholder: 'EMB' },
  { key: 'originLabel', label: 'From, in words', group: 'journey', type: 'text', maxLength: 30, placeholder: 'The Embassy' },
  { key: 'destCode', label: 'To, as a code', group: 'journey', type: 'text', maxLength: 4, placeholder: 'FVR' },
  { key: 'destLabel', label: 'To, in words', group: 'journey', type: 'text', maxLength: 30, placeholder: 'Forever' },
  { key: 'gate', label: 'Gate', group: 'journey', type: 'text', maxLength: 30, help: 'Usually the venue, kept short enough to fit the pass' },
  { key: 'ticketClass', label: 'Class', group: 'journey', type: 'text', maxLength: 60, placeholder: 'Engagement & Waleematul Nikkah' },
  { key: 'seatNote', label: 'Seat line', group: 'journey', type: 'text', maxLength: 40, placeholder: 'Reserved for you' },
  { key: 'boardingNote', label: 'Line under the barcode', group: 'journey', type: 'text', maxLength: 80, placeholder: 'Strictly by invitation' },
]

export const COMMON_FIELDS: FieldDef[] = [  { key: 'rsvpEnabled', label: 'Collect RSVPs', group: 'settings', type: 'boolean', default: true },
  // Couple
  { key: 'partner1', label: "Groom's name", group: 'couple', type: 'text', required: true, maxLength: 40, placeholder: 'Yusuf' },
  { key: 'partner2', label: "Bride's name", group: 'couple', type: 'text', required: true, maxLength: 40, placeholder: 'Aisha' },
  { key: 'tagline', label: 'Short line', group: 'couple', type: 'text', maxLength: 90, placeholder: 'Waleematul Nikkah' },

  // Families
  { key: 'brideParents', label: "Bride's family", group: 'families', type: 'text', maxLength: 120, placeholder: 'Mr. & Mrs. Adebimpe' },
  { key: 'groomParents', label: "Groom's family", group: 'families', type: 'text', maxLength: 120, placeholder: 'Alhaji & Alhaja Olamilekan' },

  // Event
  { key: 'date', label: 'Date', group: 'event', type: 'date', required: true },
  { key: 'time', label: 'Start time', group: 'event', type: 'time', placeholder: '10:00' },
  { key: 'venueName', label: 'Venue', group: 'event', type: 'text', required: true, maxLength: 120 },
  { key: 'venueAddress', label: 'Address', group: 'event', type: 'textarea', maxLength: 300 },
  { key: 'mapUrl', label: 'Google Maps link', group: 'event', type: 'url', help: 'Paste a share link from Google Maps' },
  { key: 'receptionDetails', label: 'Reception or walimah', group: 'event', type: 'textarea', maxLength: 400, help: 'Leave blank if there is only one ceremony' },

  // Faith
  {
    key: 'faith',
    label: 'Tradition',
    group: 'faith',
    type: 'select',
    default: 'none',
    help: 'Decides which verses are offered and how the page opens',
    options: [
      { value: 'none', label: 'No religious content' },
      { value: 'muslim', label: 'Muslim \u2014 Nikkah' },
      { value: 'christian', label: 'Christian \u2014 wedding' },
    ],
  },

  // Verses and hadith. A row either names an entry from the reviewed list or
  // carries the couple's own words. Either way the full text is frozen into
  // the site at publish, so editing this library can never alter a page that
  // is already live.
  {
    key: 'verses',
    label: 'Verses and hadith',
    group: 'faith',
    type: 'list',
    max: 4,
    addLabel: 'Add a verse',
    help: 'Choose from the reviewed list, or enter your own with its source',
    showWhen: [{ key: 'faith', equals: ['muslim', 'christian'] }],
    itemFields: [
      {
        key: 'pick',
        label: 'Choose',
        type: 'select',
        default: 'custom',
        options: [
          ...VERSES.map((v) => ({ value: v.value, label: v.label, tradition: v.tradition })),
          { value: 'custom', label: 'Enter my own' },
        ],
      },
      {
        key: 'text',
        label: 'The words',
        type: 'textarea',
        maxLength: 900,
        requiredWhen: { key: 'pick', equals: ['custom'] },
        showWhen: { key: 'pick', equals: ['custom'] },
      },
      {
        key: 'translation',
        label: 'Translation',
        type: 'textarea',
        maxLength: 900,
        placeholder: 'Leave blank if the words above are already in English',
        showWhen: { key: 'pick', equals: ['custom'] },
      },
      {
        key: 'source',
        label: 'Chapter and verse',
        type: 'text',
        maxLength: 120,
        requiredWhen: { key: 'pick', equals: ['custom'] },
        showWhen: { key: 'pick', equals: ['custom'] },
        placeholder: 'Surah Ar-Rum 30:21',
      },
    ],
  },

  // Story
  { key: 'story', label: 'How you met', group: 'story', type: 'textarea', maxLength: 1200 },
  {
    key: 'letter1',
    label: 'A note from the first partner',
    group: 'story',
    type: 'textarea',
    maxLength: 1500,
    help: 'Optional. Their own words, in their own voice.',
  },
  {
    key: 'letter2',
    label: 'A note from the second partner',
    group: 'story',
    type: 'textarea',
    maxLength: 1500,
    help: 'Optional',
  },

  // Photos
  { key: 'heroPhoto', label: 'Main photo', group: 'photos', type: 'image' },
  { key: 'gallery', label: 'Gallery', group: 'photos', type: 'gallery', max: 12 },

  // Details
  {
    key: 'schedule',
    label: 'Order of the day',
    group: 'details',
    type: 'list',
    max: 8,
    addLabel: 'Add an item',
    itemFields: [
      { key: 'time', label: 'Time', type: 'time' },
      { key: 'title', label: 'What happens', type: 'text', maxLength: 60 },
      { key: 'description', label: 'Note', type: 'text', maxLength: 120 },
    ],
  },
  { key: 'dressCode', label: 'Dress code', group: 'details', type: 'text', maxLength: 160 },
  { key: 'hashtag', label: 'Hashtag', group: 'details', type: 'text', maxLength: 60, placeholder: '#AishaAndYusuf' },
  {
    key: 'colours',
    label: 'Colours of the day',
    group: 'details',
    type: 'list',
    max: 6,
    addLabel: 'Add a colour',
    help: 'Shown as swatches beside the written dress code',
    itemFields: [
      { key: 'label', label: 'Name', type: 'text', maxLength: 24, placeholder: 'Lavender' },
      { key: 'hex', label: 'Colour', type: 'color', default: '#CDBCE8' },
    ],
  },
  {
    key: 'asoEbi',
    label: 'Aso Ebi',
    group: 'details',
    type: 'textarea',
    maxLength: 500,
    help: 'Leave blank if you are not running aso ebi',
  },

  // Contacts
  {
    key: 'contacts',
    label: 'Enquiry contacts',
    group: 'contacts',
    type: 'list',
    max: 5,
    addLabel: 'Add a contact',
    itemFields: [
      { key: 'name', label: 'Name', type: 'text', maxLength: 80, placeholder: 'Mrs. Islamiyah Imran' },
      { key: 'phone', label: 'Phone', type: 'text', maxLength: 24, placeholder: '0703 351 9642' },
      { key: 'role', label: 'Which side', type: 'text', maxLength: 40, placeholder: "Bride's family" },
    ],
  },

  // Questions guests ask
  {
    key: 'faq',
    label: 'Questions and answers',
    group: 'faq',
    type: 'list',
    max: 10,
    addLabel: 'Add a question',
    itemFields: [
      { key: 'question', label: 'Question', type: 'text', maxLength: 140, placeholder: 'Can I come with my children?' },
      { key: 'answer', label: 'Answer', type: 'textarea', maxLength: 600 },
    ],
  },
  // Settings
  { key: 'accent', label: 'Accent colour', group: 'settings', type: 'color', default: '#9A7634' },
  {
    key: 'background',
    label: 'Background colour',
    group: 'settings',
    type: 'color',
    default: '#F7F2E8',
    help: 'Any colour you like. The writing adjusts itself to stay readable on it.',
  },
  {
    key: 'fonts',
    label: 'Lettering',
    group: 'settings',
    type: 'select',
    default: 'editorial',
    options: FONT_OPTIONS,
  },
  { key: 'showCountdown', label: 'Show countdown', group: 'settings', type: 'boolean', default: true },
  { key: 'rsvpEnabled', label: 'Collect RSVPs', group: 'settings', type: 'boolean', default: true },
  {
    key: 'wishesEnabled',
    label: 'Let guests leave a wish',
    group: 'settings',
    type: 'boolean',
    default: true,
    help: 'Nothing appears on your page until you approve it',
  },
    { key: 'rsvpDeadline', label: 'RSVP closes on', group: 'settings', type: 'date' },
]