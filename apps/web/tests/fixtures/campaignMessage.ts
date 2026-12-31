import type { CampaignMessage, PlayedMessage } from "@/lib/api/playedMessage";

/** `GET /v1/campaigns/{id}/message`: a campaign whose agent talks, unless a suite says otherwise. */
export function messageView(over: Partial<CampaignMessage> = {}): CampaignMessage {
  return {
    offered: true,
    plays_message: false,
    message: null,
    making: null,
    can_change: true,
    max_chars: 600,
    max_seconds: 60,
    max_upload_bytes: 2_000_000,
    step_seconds: 30,
    step_inr: "0.75",
    begins_with: null,
    ...over,
  };
}

/** One message, ready to play. */
export function playedMessage(over: Partial<PlayedMessage> = {}): PlayedMessage {
  return {
    id: "0192f0aa-7777-7000-8000-000000000001",
    source: "typed",
    words: "We are closed on 1 January.",
    voice_id: "voice-1",
    voice_name: "Clear 1",
    file_name: null,
    status: "ready",
    problem: null,
    seconds: 24,
    bars: [10, 60, 100, 30, 80, 20],
    audio_url: "https://sound.example/one.wav",
    created_at: "2026-12-29T06:00:00Z",
    ...over,
  };
}
