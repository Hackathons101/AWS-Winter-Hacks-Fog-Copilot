import type { RiskAssessment } from '@fog/contracts';

export type Lang = 'en' | 'hi';

// Hard rule: no text or voice line may say or imply the road is clear.
// Audio is pre-recorded per key, so texts contain no numbers (numbers go in Alert.params for the HUD).
const EN = {
  sensor_failure: 'Cannot assess road. Slow down.',
  speed_too_high: 'Too fast for this visibility. Slow down now.',
  speed_caution: 'Reduce speed. Visibility is low.',
  low_visibility: 'Low visibility ahead. Drive carefully.',
  lead_vehicle_closing: 'Vehicle ahead getting closer.',
  stopped_vehicle: 'Stopped vehicle ahead.',
  hazard_ahead_critical: 'Danger ahead. Brake.',
  bend_ahead: 'Sharp bend ahead. Slow down.',
} as const;

export type MessageKey = keyof typeof EN;

export const MESSAGES: Record<Lang, Record<MessageKey, string>> = {
  en: EN,
  hi: {
    sensor_failure: 'सड़क का आकलन नहीं हो पा रहा। गति धीमी करें।',
    speed_too_high: 'इस दृश्यता के लिए गति बहुत ज़्यादा है। अभी धीमे चलें।',
    speed_caution: 'गति कम करें। दृश्यता कम है।',
    low_visibility: 'आगे दृश्यता कम है। सावधानी से चलें।',
    lead_vehicle_closing: 'आगे वाला वाहन पास आ रहा है।',
    stopped_vehicle: 'आगे वाहन रुका हुआ है।',
    hazard_ahead_critical: 'आगे ख़तरा है। ब्रेक लगाएँ।',
    bend_ahead: 'आगे तेज़ मोड़ है। गति धीमी करें।',
  },
};

/** Used by scripts/gen_audio_polly.ts to generate one MP3 per key and language. */
export const MESSAGE_KEYS = Object.keys(EN) as MessageKey[];

/** Text for a key (HUD banner and Web Speech fallback). Unknown key -> empty string. */
export function formatMessage(key: string, lang: Lang): string {
  return (MESSAGES[lang] as Record<string, string>)[key] ?? '';
}

/** Maps a RiskAssessment to the alert message. Returns null when nothing should be announced. */
export function describeRisk(
  r: RiskAssessment,
): { messageKey: MessageKey; params: Record<string, number | string> } | null {
  if (r.severity === 'none') return null;
  const critical = r.severity === 'critical';
  let messageKey: MessageKey | null = null;

  switch (r.reason) {
    case 'sensor_failure': messageKey = 'sensor_failure'; break;
    case 'hazard_ahead': messageKey = critical ? 'hazard_ahead_critical' : 'lead_vehicle_closing'; break;
    case 'stopped_vehicle': messageKey = critical ? 'hazard_ahead_critical' : 'stopped_vehicle'; break;
    case 'bend_ahead': messageKey = 'bend_ahead'; break;
    case 'speed_vs_visibility':
      messageKey = critical ? 'speed_too_high' : r.severity === 'caution' ? 'speed_caution' : 'low_visibility';
      break;
    default: return null; // 'nominal'
  }

  const params: Record<string, number | string> = {
    stoppingM: Math.round(r.stoppingDistM),
    visibleM: Math.round(r.visibleDistM),
  };
  if (r.suggestedSpeedKmh != null) params.suggestedKmh = Math.round(r.suggestedSpeedKmh);
  return { messageKey, params };
}