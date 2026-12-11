<script setup lang="ts">
// The song list's setlist picker (#202): a button that opens a panel of the choir's setlists by
// year. Eero picked it on 2026-12-11 over a sorted dropdown, quick buttons and a tab of setlists.
import { computed, ref } from "vue";
import { remembered, type Setlist } from "../api";
import { t } from "../i18n";
import { byYear, findSetlists } from "../setlists";
import Icon from "./Icon.vue";

const props = defineProps<{ choir: string; setlists: Setlist[]; picked: Setlist | null; songCount: number; admin: boolean }>();
const emit = defineEmits<{ pick: [id: number | null]; create: [] }>();

/** With more setlists than this, the panel has a search and the ones opened last on this device. */
const FEW = 8;
const RECENT_SHOWN = 3;
const many = computed(() => props.setlists.length > FEW);
const query = ref("");
const searching = computed(() => many.value && query.value.trim() !== "");
const recentIds = ref<number[]>([]);

/** A setlist as a screen reader says it: the bare number beside the name does not say what it counts. */
const spoken = (name: string, songs: number) => `${name}, ${t.value.songCount(songs)}`;

/** What the panel shows, top to bottom. */
const sections = computed((): { key: string; heading: string; lists: Setlist[] }[] => {
  const found = searching.value ? findSetlists(props.setlists, query.value) : props.setlists;
  const groups = byYear(found);
  const years = groups.map((g) => ({
    key: `year-${g.year}`,
    // Where no setlist has a year, one heading over them all would say nothing.
    heading: g.year || (groups.length > 1 ? t.value.setlistsWithoutYear : ""),
    lists: g.lists,
  }));
  const recent = many.value && !searching.value
    ? recentIds.value.flatMap((id) => props.setlists.find((l) => l.id === id) ?? []).slice(0, RECENT_SHOWN) : [];
  return recent.length ? [{ key: "recent", heading: t.value.recentSetlists, lists: recent }, ...years] : years;
});

const panel = ref<HTMLDialogElement | null>(null);
function open() {
  query.value = "";
  recentIds.value = remembered.recentSetlists(props.choir);
  panel.value?.showModal();
}
function choose(id: number | null) {
  if (id !== null) remembered.addRecentSetlist(props.choir, id);
  panel.value?.close();
  emit("pick", id);
}
function create() {
  panel.value?.close();
  emit("create");
}
</script>

<template>
  <button type="button" class="setlist-button" :class="{ picked }" aria-haspopup="dialog"
    :aria-label="`${t.setlist}: ${spoken(picked?.name ?? t.allSongs, picked?.songs.length ?? songCount)}`" @click="open">
    <span class="name">{{ picked?.name ?? t.allSongs }}</span>
    <span class="count">{{ picked?.songs.length ?? songCount }}</span><span aria-hidden="true">▾</span>
  </button>
  <!-- A tap beside the panel lands on the dialog itself. -->
  <dialog ref="panel" class="setlist-panel" :aria-label="t.setlists" @click.self="panel?.close()">
    <div class="inner">
      <header>
        <h2>{{ t.setlists }}</h2>
        <button v-if="admin" type="button" @click="create">{{ t.newSetlist }}</button>
        <button type="button" class="link close" :aria-label="t.close" @click="panel?.close()"><Icon name="close" /></button>
      </header>
      <input v-if="many" v-model="query" class="search" type="search" :placeholder="t.searchSetlists" :aria-label="t.searchSetlists" />
      <div class="lists">
        <ul v-if="!searching">
          <li><button type="button" :class="{ on: !picked }" :aria-current="!picked" :aria-label="spoken(t.allSongs, songCount)" @click="choose(null)">
            <span class="name">{{ t.allSongs }}</span><span class="count">{{ songCount }}</span></button></li>
        </ul>
        <section v-for="s in sections" :key="s.key">
          <h3 v-if="s.heading">{{ s.heading }}</h3>
          <ul>
            <li v-for="l in s.lists" :key="l.id"><button type="button" :class="{ on: l.id === picked?.id }" :aria-current="l.id === picked?.id"
              :aria-label="spoken(l.name, l.songs.length)" @click="choose(l.id)"><span class="name">{{ l.name }}</span><span class="count">{{ l.songs.length }}</span></button></li>
          </ul>
        </section>
        <p v-if="!sections.length" class="hint">{{ t.noSetlistFound }}</p>
      </div>
    </div>
  </dialog>
</template>
