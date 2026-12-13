<script lang="ts">
  // A muted "AFK" word after a name in a "who is on" list (AFK-23). Online players only; the caller passes `since`
  // only for a row that says afk: true. The title names the time in the visitor's zone.
  import { dateTime, hm, zoneName } from "#lib/format/dates.ts";

  let { since }: { since: number } = $props();
  const title = $derived(`AFK since ${hm(since)} ${zoneName(since)}`);
  const full = $derived(dateTime(since));
</script>

<span class="afk" {title} data-since={full}>AFK</span>

<style>
  .afk {
    color: var(--ink-muted);
    font-size: 12px;
  }
</style>
