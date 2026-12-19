
/**
 * Generates one MP3 per message key and language into
 * app/public/audio/{lang}/{key}.mp3
 *
 * Run: pnpm dlx tsx scripts/gen_audio_polly.ts
 */

import { PollyClient, SynthesizeSpeechCommand } from '@aws-sdk/client-polly';
import { mkdir, writeFile } from 'node:fs/promises';
import { MESSAGES, MESSAGE_KEYS, type Lang } from '../packages/core/src/alerts/messages';

const VOICE = 'Kajal';
const LANG_CODE: Record<Lang, 'en-IN' | 'hi-IN'> = {
  en: 'en-IN',
  hi: 'hi-IN',
};

async function main() {
  const polly = new PollyClient({
    region: process.env.AWS_REGION ?? 'ap-south-1',
  });

  for (const lang of Object.keys(MESSAGES) as Lang[]) {
    const dir = `app/public/audio/${lang}`;

    await mkdir(dir, { recursive: true });

    for (const key of MESSAGE_KEYS) {
      const out = await polly.send(
        new SynthesizeSpeechCommand({
          Text: MESSAGES[lang][key],
          VoiceId: VOICE,
          Engine: 'neural',
          LanguageCode: LANG_CODE[lang],
          OutputFormat: 'mp3',
        })
      );

      await writeFile(
        `${dir}/${key}.mp3`,
        Buffer.from(await out.AudioStream!.transformToByteArray())
      );

      console.log(`wrote ${dir}/${key}.mp3`);
    }
  }
}

main().catch((error) => {
  console.error('Audio generation failed:', error);
  process.exitCode = 1;
});
