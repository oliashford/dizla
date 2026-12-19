# European Portuguese tutor app: design

Dec 19, 2026 · @Oli

## Goal and users

The goal is a private tutor that runs entirely on the phone, so Oli (Pixel 10) and his wife (iPhone 16 Pro) can practise listening and speaking European Portuguese (pt-PT, not Brazilian) and get corrections and a level estimate.

- Works in both directions: English to Portuguese (production) and Portuguese to English (comprehension).
- Each person has their own level and their own review queue.
- One Expo app, built once for both phones.

## Version one

Version one is a placement check, a 10-minute nightly session, and flashcards generated from mistakes. Everything else waits.

1. **Placement check** (first run only, about 5 minutes): steps difficulty up or down and gives a rough CEFR level per person. The level can be overridden by hand.
2. **Nightly 10-minute session:** about 3 minutes reviewing old cards, 6 minutes on one scenario, 1 minute recapping what was missed.
3. **Scenarios:** the tutor plays a role in European Portuguese, for example the butcher, the builders’ merchant, a tradesperson, or a glamping guest. A mode switch sets the direction: “say it” (the tutor gives English, you say it in Portuguese) or “understand it” (the tutor speaks Portuguese, you answer in English or Portuguese).
4. **Flashcards from real mistakes:** each correction becomes a card, shown for approval for the first few weeks so errors and Brazilian drift are caught. Cards come back on a spaced schedule, and each direction is scheduled separately.

## Learning design

The design leans on the strongest findings in language-learning research. Each point is a leaning to revise after real use, not a fixed rule.

- **Produce, don’t just recognise.** Cards ask you to say the Portuguese aloud. Whole sentences with a blanked word are preferred to isolated words.
- **Spaced review.** Missed items return at growing intervals, roughly a day, three days, a week, then a month.
- **Mostly understandable input.** Research suggests about 95 to 98 percent of the words should be known. Scenario difficulty is tuned toward that.
- **Corrections that prompt self-correction.** The tutor asks for another try before giving the answer.
- **Two streams.** Directed scenarios (butcher, construction, land, glamping guests) are the main activity. A frequency-based core stream (common words, top verbs, connecting words learned as whole phrases) can be added later. No research I found sets the ideal ratio between them.
- **Both directions.** English to Portuguese is harder and is the priority if time is short. Most tutor talk stays in Portuguese, with translation drills kept short.
- **Level.** A CEFR-style estimate sets how much Portuguese the tutor speaks, whether explanations are in English, scenario difficulty, and flashcard sentence complexity. It moves slowly over several sessions and can be overridden. Speech recognition errors can look like learner mistakes, and the estimate is not validated against an official exam, so treat it as rough.
- **Short and regular.** Ten minutes most days beats long occasional sessions.

## Technology

Both phones can hold the planned models. The Pixel 10 has 12 GB RAM and the iPhone 16 Pro has 8 GB, and one developer reported a per-app ceiling of about 6 GB on an 8 GB iPhone (a single forum report, not Apple documentation).

| Part | Choice | Size and notes | Status |
| --- | --- | --- | --- |
| Tutor model | Gemma 4 E2B, text only, via LiteRT-LM or llama.rn | 2.58 GB in the LiteRT-LM build. Peak memory was 1.45 GB on an iPhone 17 Pro GPU, not the 16 Pro. | Builds exist for both platforms. Speed on these phones untested. |
| Speaking (pt-PT) | Piper voice “tugão” through react-native-sherpa-onnx | 63 MB | Confirmed on both platforms |
| Listening (pt-PT) | CAMÕES, a Whisper large-v3 fine-tuned for European Portuguese, through whisper.cpp quantised to q5\_0 | large-v3 at q5\_0 is 1.1 GiB | Conversion and phone speed unconfirmed |
| Listening alternatives | Pixel 10: ML Kit speech API, which lists pt-PT (alpha, Kotlin only). iPhone: iOS 26 SpeechTranscriber. | Pixel 10 only for the ML Kit route. iPhone needs a runtime check of supported locales. | Unconfirmed for pt-PT |
| English speech | Each phone’s system voice and a standard English recogniser |  | Not checked. CAMÕES may not handle English well. |
| App | One Expo app as a dev build, not Expo Go | llama.rn needs React Native’s New Architecture | Confirmed |

## Unknowns and test plan

The main risk is recognising European Portuguese speech accurately on the phones, so test recognisers on recordings of both users before writing app code.

1. Record about 20 phrases each from Oli and his wife, including tricky pt-PT ones: reduced vowels, “pequeno-almoço”, and numbers like “vinte e quatro”.
2. Run them through each candidate: CAMÕES via whisper.cpp q5\_0, Gemma 4 audio, the Pixel 10 ML Kit speech API, and iOS SpeechTranscriber with pt-PT.
3. Compare the words each gets right and how fast it runs on the actual phones.
4. Pick a recogniser per platform. They may differ between Android and iPhone.

Still unknown:

- **Gemma 4 on pt-PT audio.** No benchmark found. Audio clips are capped at 30 seconds.
- **CAMÕES conversion.** whisper.cpp documents converting Hugging Face fine-tunes, but this specific model is untested.
- **Android offline pt-PT system voice.** Not confirmed, which is why Piper is used on both phones.
- **Pronunciation scoring.** No on-device pt-PT scorer found. The fallback is comparing the transcript with the target phrase, which catches large errors but not subtle accent issues.
- **Fallback if phones struggle:** a small home server that both phones talk to over wifi.

## Later ideas

These are left out of version one on purpose and can be added once both users have tried it for a couple of weeks.

- **Core-word stream:** a frequency-based list of common words, top verbs and connecting words, reviewed on the same spaced schedule.
- **Images on cards:** pictures help mainly with concrete nouns (cleaver, scaffolding) and barely with abstract words. Use your own photos from the butcher or the building site rather than generated images.
- **Shadowing mode:** repeat a sentence right after hearing it, to train pt-PT sounds.
- **Listening cards:** the card plays audio and you say or type what you heard.
- **Separate listening and speaking levels** and progress views.
- **Kokoro pt-PT voice** as an upgrade over Piper. It would need an ONNX export and a port of its pronunciation front end, which is unconfirmed.

## Sources

From search results on 19 December 2026; the pages were not individually opened, so check figures before relying on them.

- [Pixel 10 specs](https://m.gsmarena.com/google_pixel_10-ampp-13979.php)
- [iPhone 16 RAM (MacRumors)](https://www.macrumors.com/2024/09/09/all-iphone-16-models-have-8gb-ram/)
- [iPhone per-app memory limit (Apple forums)](https://developer.apple.com/forums/thread/834805)
- [Gemma 4 on LiteRT-LM](https://developers.google.com/edge/litert-lm/models/gemma-4)
- [Gemma 4 audio understanding](https://ai.google.dev/gemma/docs/capabilities/audio)
- [Piper pt\_PT tugão voice](https://huggingface.co/rhasspy/piper-voices/tree/refs%2Fpr%2F15/pt/pt_PT/tug%C3%A3o/medium)
- [react-native-sherpa-onnx](https://github.com/XDcobra/react-native-sherpa-onnx)
- [CAMÕES Whisper ASR](https://huggingface.co/amalia-llm/CAMOES-whisper-asr)
- [CAMÕES paper](https://arxiv.org/abs/2508.19721v1)
- [whisper.cpp model conversion](https://www.github.com/ggerganov/whisper.cpp/blob/master/models/README.md)
- [llama.rn](https://github.com/mybigday/llama.rn/wiki)
- [ML Kit GenAI speech recognition](https://developers.google.com/ml-kit/genai/speech-recognition/android?hl=id)
- [iOS SpeechTranscriber device support (Apple forums)](https://developer.apple.com/forums/thread/806765)
- [Google Translate practice](https://support.google.com/translate/answer/16475590)
