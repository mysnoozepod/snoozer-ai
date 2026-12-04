# What to Expect showroom orientation

The orientation follows Welcome and uses the same Snoozer artwork, branding, and primary action styling. The header keeps the existing Rewards and End Session controls. The four stages use a vertical list with separate treatment for the currently spoken stage and the shopper’s progress.

## Spoken guide

Snoozer’s personalized Welcome clip continues through the route transition. Four normal-priority HUD jobs follow it in order on the shared voice queue. The caption and spoken-stage highlight follow the current clip or its caption-only counterpart. Once narration is finished, emphasis returns to the shopper’s current stage.

1. “Here’s how your Snooze Session works. First, we’ll build your sleep profile so I can understand how you sleep.”
2. “Next, I’ll show you which SnoozePods to try. You’ll get to feel the mattresses for yourself and follow a guided Rest Test.”
3. “Then we’ll explore Sleep Essentials, like pillows, bedding, and protection that work with your setup.”
4. “Finally, we’ll bring your favorites together. You can personalize your setup and get ready for checkout. Ready? Let’s start your sleep assessment.”

The returning introduction says “Your sleep profile is ready, so I’ll use what you’ve told me about how you sleep.” The closing points an assessed shopper to their recommended SnoozePods. When there is confirmed Rest Test, Sleep Essentials, or setup progress, Snoozer acknowledges that progress and explains where the shopper can pick up. The Welcome station opens saved recommendations for assessed shoppers through the existing Results route.

The frontend’s curated HUD module holds the exact copy and captions. The existing Polly endpoint supplies the audio. Replay starts the four-stage guide from its beginning. Mute continues the guide in captions. The primary action and Human Assistance can stop queued narration, and the shopper chooses when to leave.

## Progress sources

A confirmed assessment snapshot or Active Journey recommendation marks the sleep profile complete. An acknowledged Rest Test with a completion timestamp marks the testing stage complete. Reviewing every required category in the existing journey-scoped Sleep Essentials progress service marks that stage complete. A completed visit or recorded checkout handoff marks setup complete. Narration never writes progress.

## Staging acceptance

Run the existing synthetic-arrival acceptance with the orientation flag. Use separate frontend and backend commits for a frontend-only release. The fixture is scoped to staging and is revoked after the run.

`node scripts/runWelcomeArrivalLive.mjs <frontend-sha> <lambda-version> <screenshot-directory> <backend-sha> --what-to-expect`
