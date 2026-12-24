// "Show me around" — a short overlay walk-through that points at the parts of the app a new user cares
// about: home, recording a spray, recording a treatment, money, and keeping a backup. One tip at a time.
// The overlay itself is drawn in app.js (it measures the live nav); here are the pure step definitions
// and the "already shown" flag, so the step list and its adapt-to-the-farm filtering can be unit-tested.

export const TOUR_SEEN = 'tourSeen';

// `nav` is the hash of the nav link the tip points at; `requires` limits a tip to farms that run that.
export const TOUR_STEPS = [
  { key: 'home', nav: '#/', title: 'Your home base',
    text: 'Everything that needs you shows up here first — withdrawals, re-entry, reminders, and your money totals.' },
  { key: 'spray', nav: '#/crops', requires: 'crops', title: 'Record a spray',
    text: 'Open Crops, tap a field, and add a spray. It sets your "stay out of the field" and "don\'t harvest yet" dates for you.' },
  { key: 'treatment', nav: '#/herd', requires: 'livestock', title: 'Record a treatment',
    text: 'Open Herd, tap an animal, and add a treatment. It sets the meat withdrawal date from the label, so you know when it can ship.' },
  { key: 'money', nav: '#/more', title: 'Money in and out',
    text: 'Sales and expenses live under More ▸ Money, with your totals for the year.' },
  { key: 'backup', nav: '#/more', title: 'Keep a backup',
    text: 'Your records stay on this device. Under More ▸ Backup, download a file to keep them safe — your email or a USB stick.' },
];

/** The tips for this farm: the spray tip only for crops, the treatment tip only for livestock. */
export function tourFor(farm) {
  return TOUR_STEPS.filter(s => !s.requires || (farm && farm[s.requires]));
}
