import { assert, assertEquals } from "jsr:@std/assert@1";
import { type MediaContext, type MediaRepo, type RoomVideo, runMediaTool } from "./media.ts";

// What find_room_video sees: only On videos linked to a room (the repo filters
// is_active and room_id), so a switched-off video is never in this list.
const VIDEOS: RoomVideo[] = [
  { title: "Room 101 tour", file_url: "https://x.supabase.co/storage/v1/object/public/site-media/rooms/101.mp4", room_number: "101", room_type: "Single Studio" },
  { title: "Room 102 tour", file_url: "https://x.supabase.co/storage/v1/object/public/site-media/rooms/102.mp4", room_number: "102", room_type: "Double Studio" },
  { title: "Room 202 tour", file_url: "https://x.supabase.co/storage/v1/object/public/site-media/rooms/202.mp4", room_number: "202", room_type: "Double Studio" },
  { title: "Bad link", file_url: "javascript:alert(1)", room_number: "301", room_type: "Family/2BHK" },
];

const repo = (videos: RoomVideo[] = VIDEOS, throws = false): MediaRepo => ({
  roomVideos: () => (throws ? Promise.reject(new Error("db down")) : Promise.resolve(videos)),
});
const ctx = (): MediaContext => ({ attachments: [] });

Deno.test("room number: shows that room's video", async () => {
  const c = ctx();
  const r = await runMediaTool("find_room_video", { room_number: " 102 " }, repo(), c);
  assertEquals(JSON.parse(r.content).shown, true);
  assertEquals(c.attachments, [{ type: "video", url: VIDEOS[1].file_url, title: "Room 102 tour" }]);
  // The AI never gets the link.
  assert(!r.content.includes("http"));
});

Deno.test("room number without a video: no video, never another room's", async () => {
  const c = ctx();
  const r = await runMediaTool("find_room_video", { room_number: "201" }, repo(), c);
  assertEquals(JSON.parse(r.content).shown, false);
  assertEquals(c.attachments.length, 0);
});

Deno.test("room type with two rooms that have different videos: ask which room", async () => {
  const c = ctx();
  const r = await runMediaTool("find_room_video", { room_type: "double" }, repo(), c);
  const body = JSON.parse(r.content);
  assertEquals(body.shown, false);
  assertEquals(body.ask_which_room, true);
  assertEquals(body.rooms_with_video, ["102", "202"]);
  assertEquals(c.attachments.length, 0);
});

Deno.test("room type with only one room's video: shows it", async () => {
  const c = ctx();
  const r = await runMediaTool("find_room_video", { room_type: "Single" }, repo(), c);
  assertEquals(JSON.parse(r.content).shown, true);
  assertEquals(c.attachments[0].url, VIDEOS[0].file_url);
});

Deno.test("room type where all rooms share the same video: shows it", async () => {
  const shared = "https://x.supabase.co/storage/v1/object/public/site-media/rooms/double.mp4";
  const c = ctx();
  const videos = VIDEOS.map((v) => (v.room_type === "Double Studio" ? { ...v, file_url: shared } : v));
  const r = await runMediaTool("find_room_video", { room_type: "double" }, repo(videos), c);
  assertEquals(JSON.parse(r.content).shown, true);
  assertEquals(c.attachments.map((a) => a.url), [shared]);
});

Deno.test("no room given: the AI must ask", async () => {
  const c = ctx();
  const r = await runMediaTool("find_room_video", {}, repo(), c);
  assertEquals(r.isError, true);
  assertEquals(c.attachments.length, 0);
});

Deno.test("a non-https link is never attached", async () => {
  const c = ctx();
  const r = await runMediaTool("find_room_video", { room_number: "301" }, repo(), c);
  assertEquals(JSON.parse(r.content).shown, false);
  assertEquals(c.attachments.length, 0);
});

Deno.test("switched-off or unlinked videos are not offered (empty list: no video)", async () => {
  const c = ctx();
  const r = await runMediaTool("find_room_video", { room_number: "101" }, repo([]), c);
  assertEquals(JSON.parse(r.content).shown, false);
  assertEquals(c.attachments.length, 0);
});

Deno.test("only one video per reply", async () => {
  const c = ctx();
  await runMediaTool("find_room_video", { room_number: "101" }, repo(), c);
  const r = await runMediaTool("find_room_video", { room_number: "102" }, repo(), c);
  assertEquals(JSON.parse(r.content).shown, false);
  assertEquals(c.attachments.length, 1);
});

Deno.test("a database error is never a guess", async () => {
  const c = ctx();
  const r = await runMediaTool("find_room_video", { room_number: "101" }, repo(VIDEOS, true), c);
  assertEquals(r.isError, true);
  assertEquals(c.attachments.length, 0);
});
