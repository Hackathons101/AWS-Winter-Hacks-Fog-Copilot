import type { Cls, RiskAssessment } from '@fog/contracts';

export type Lang = 'en' | 'hi';

// Hard rule: no text or voice line may say or imply the road is clear.
// Audio is pre-recorded per key, so texts contain no numbers (numbers go in Alert.params for the HUD).
const BASE_MESSAGES = {
  sensor_failure: 'Cannot assess road. Slow down.',
  speed_too_high: 'Too fast for this visibility. Slow down now.',
  speed_caution: 'Reduce speed. Visibility is low.',
  low_visibility: 'Low visibility ahead. Drive carefully.',
  lead_vehicle_closing: 'Vehicle ahead getting closer.',
  stopped_object: 'Stopped object ahead.',
  hazard_ahead_critical: 'Danger ahead. Brake.',
  bend_ahead: 'Sharp bend ahead. Slow down.',
} as const;

type ClassMessageVariants = {
  hazardAhead: string;
  criticalHazardAhead: string;
  stoppedObject: string;
  criticalStoppedObject: string;
};

const CLASS_MESSAGES: Record<Cls, Record<Lang, ClassMessageVariants>> = {
  car: {
    en: {
      hazardAhead: 'Car ahead getting closer.',
      criticalHazardAhead: 'Danger: car ahead. Brake.',
      stoppedObject: 'Stopped car ahead.',
      criticalStoppedObject: 'Stopped car ahead. Brake.',
    },
    hi: {
      hazardAhead: 'आगे कार पास आ रही है।',
      criticalHazardAhead: 'आगे कार से ख़तरा है। ब्रेक लगाएँ।',
      stoppedObject: 'आगे कार रुकी हुई है।',
      criticalStoppedObject: 'आगे कार रुकी हुई है। ब्रेक लगाएँ।',
    },
  },
  truck: {
    en: {
      hazardAhead: 'Truck ahead getting closer.',
      criticalHazardAhead: 'Danger: truck ahead. Brake.',
      stoppedObject: 'Stopped truck ahead.',
      criticalStoppedObject : 'Stopped truck ahead. Brake.',
    },
    hi: {
      hazardAhead: 'आगे ट्रक पास आ रहा है।',
      criticalHazardAhead: 'आगे ट्रक से ख़तरा है। ब्रेक लगाएँ।',
      stoppedObject: 'आगे ट्रक रुका हुआ है।',
      criticalStoppedObject : 'आगे ट्रक रुका हुआ है। ब्रेक लगाएँ।',
    },
  },
  bus: {
    en: {
      hazardAhead: 'Bus ahead getting closer.',
      criticalHazardAhead: 'Danger: bus ahead. Brake.',
      stoppedObject: 'Stopped bus ahead.',
      criticalStoppedObject : 'Stopped bus ahead. Brake.',
    },
    hi: {
      hazardAhead: 'आगे बस पास आ रही है।',
      criticalHazardAhead: 'आगे बस से ख़तरा है। ब्रेक लगाएँ।',
      stoppedObject: 'आगे बस रुकी हुई है।',
      criticalStoppedObject : 'आगे बस रुकी हुई है। ब्रेक लगाएँ।',
    },
  },
  two_wheeler: {
    en: {
      hazardAhead: 'Two-wheeler ahead getting closer.',
      criticalHazardAhead: 'Danger: two-wheeler ahead. Brake.',
      stoppedObject: 'Stopped two-wheeler ahead.',
      criticalStoppedObject   : 'Stopped two-wheeler ahead. Brake.',
    },
    hi: {
      hazardAhead: 'आगे दोपहिया वाहन पास आ रहा है।',
      criticalHazardAhead: 'आगे दोपहिया वाहन से ख़तरा है। ब्रेक लगाएँ।',
      stoppedObject: 'आगे दोपहिया वाहन रुका हुआ है।',
      criticalStoppedObject     : 'आगे दोपहिया वाहन रुका हुआ है। ब्रेक लगाएँ।',
    },
  },
  person: {
    en: {
      hazardAhead: 'Person ahead getting closer.',
      criticalHazardAhead: 'Danger: person ahead. Brake.',
      stoppedObject: 'Person stopped ahead.',
      criticalStoppedObject : 'Person stopped ahead. Brake.',
    },
    hi: {
      hazardAhead: 'आगे व्यक्ति पास आ रहा है।',
      criticalHazardAhead: 'आगे व्यक्ति से ख़तरा है। ब्रेक लगाएँ।',
      stoppedObject: 'आगे व्यक्ति रुका हुआ है।',
      criticalStoppedObject : 'आगे व्यक्ति रुका हुआ है। ब्रेक लगाएँ।',
    },
  },
  animal: {
    en: {
      hazardAhead: 'Animal ahead getting closer.',
      criticalHazardAhead: 'Danger: animal ahead. Brake.',
      stoppedObject: 'Stopped animal ahead.',
      criticalStoppedObject : 'Stopped animal ahead. Brake.',
    },
    hi: {
      hazardAhead: 'आगे जानवर पास आ रहा है।',
      criticalHazardAhead: 'आगे जानवर से ख़तरा है। ब्रेक लगाएँ।',
      stoppedObject: 'आगे जानवर रुका हुआ है।',
      criticalStoppedObject : 'आगे जानवर रुका हुआ है। ब्रेक लगाएँ।',
    },
  },
  auto_rickshaw: {
    en: {
      hazardAhead: 'Auto-rickshaw ahead getting closer.',
      criticalHazardAhead: 'Danger: auto-rickshaw ahead. Brake.',
      stoppedObject: 'Stopped auto-rickshaw ahead.',
      criticalStoppedObject : 'Stopped auto-rickshaw ahead. Brake.',
    },
    hi: {
      hazardAhead: 'आगे ऑटो-रिक्शा पास आ रहा है।',
      criticalHazardAhead: 'आगे ऑटो-रिक्शा से ख़तरा है। ब्रेक लगाएँ।',
      stoppedObject: 'आगे ऑटो-रिक्शा रुका हुआ है।',
      criticalStoppedObject : 'आगे ऑटो-रिक्शा रुका हुआ है। ब्रेक लगाएँ।',
    },
  },
};

type ClassMessageKey =
  | `hazard_ahead_${Cls}`
  | `hazard_ahead_${Cls}_critical`
  | `stopped_${Cls}`
  | `stopped_${Cls}_critical`;

function classMessageKeys(cls: Cls): {
  hazardAhead: `hazard_ahead_${Cls}`;
  criticalHazardAhead: `hazard_ahead_${Cls}_critical`;
  stoppedObject: `stopped_${Cls}`;
  criticalStoppedObject: `stopped_${Cls}_critical`;
} {
  return {
    hazardAhead: `hazard_ahead_${cls}`,
    criticalHazardAhead: `hazard_ahead_${cls}_critical`,
    stoppedObject: `stopped_${cls}`,
    criticalStoppedObject: `stopped_${cls}_critical`,
  };
}

function buildClassMessages(lang: Lang): Record<ClassMessageKey, string> {
  const messages = {} as Record<ClassMessageKey, string>;
  for (const cls of Object.keys(CLASS_MESSAGES) as Cls[]) {
    const keys = classMessageKeys(cls);
    const variants = CLASS_MESSAGES[cls][lang];
    messages[keys.hazardAhead] = variants.hazardAhead;
    messages[keys.criticalHazardAhead] = variants.criticalHazardAhead;
    messages[keys.stoppedObject] = variants.stoppedObject;
    messages[keys.criticalStoppedObject] = variants.criticalStoppedObject;
  }
  return messages;
}

const EN = { ...BASE_MESSAGES, ...buildClassMessages('en') } as const;
const HI_BASE_MESSAGES = {
  sensor_failure: 'सड़क का आकलन नहीं हो पा रहा। गति धीमी करें।',
  speed_too_high: 'इस दृश्यता के लिए गति बहुत ज़्यादा है। अभी धीमे चलें।',
  speed_caution: 'गति कम करें। दृश्यता कम है।',
  low_visibility: 'आगे दृश्यता कम है। सावधानी से चलें।',
  lead_vehicle_closing: 'आगे वाला वाहन पास आ रहा है।',
  stopped_object: 'आगे वस्तु रुकी हुई है।',
  hazard_ahead_critical: 'आगे ख़तरा है। ब्रेक लगाएँ।',
  bend_ahead: 'आगे तेज़ मोड़ है। गति धीमी करें।',
};
const HI = { ...HI_BASE_MESSAGES, ...buildClassMessages('hi') } as const;

export type MessageKey = keyof typeof EN;

export const MESSAGES: Record<Lang, Record<MessageKey, string>> = {
  en: EN,
  hi: HI,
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
  const hazardsAhead = r.hazards[0] ?? null;
  const classKeys = hazardsAhead ? classMessageKeys(hazardsAhead.cls) : null;
  let messageKey: MessageKey | null = null;

  switch (r.reason) {
    case 'sensor_failure': messageKey = 'sensor_failure'; break;
    case 'hazard_ahead':
      messageKey = classKeys
        ? critical ? classKeys.criticalHazardAhead : classKeys.hazardAhead
        : critical ? 'hazard_ahead_critical' : 'lead_vehicle_closing';
      break;
    case 'stopped_object':
      messageKey = classKeys
        ? critical ? classKeys.criticalStoppedObject : classKeys.stoppedObject
        : 'stopped_object';
      break;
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