<template>
  <div class="flex w-full grow flex-col">
    <button
      v-for="item in items"
      :key="item.name"
      class="flex w-full flex-row items-center gap-3 rounded-md p-2 px-3 text-zinc-500 hover:bg-zinc-200 dark:text-zinc-300/80 dark:hover:bg-zinc-800"
      @click="item.action()">
      <!-- Icon -->

      <component
        :is="item.icon"
        class="size-4 shrink-0" />

      <!-- Name -->

      <p class="text-sm font-normal">
        {{ item.name }}
      </p>
    </button>
  </div>
</template>

<script setup lang="ts">
import { useJournalStore } from "@/store/journal-store";
import { useSearchStore } from "@/store/search-store";
import { useSlidePanelStore } from "@/store/slide-panel-store";
import { Download, FileText, Printer, Search, Settings } from "lucide-vue-next";
import type { Component } from "vue";
import { toast } from "vue-sonner";

// ------------------------ Interfaces

interface SideMenuItem {
  name: string;
  icon: Component;
  action: () => void;
}

// ------------------------ Variables

const slidePanelStore = useSlidePanelStore();
const journalStore = useJournalStore();
const searchStore = useSearchStore();

// ------------------------ Functions

async function exportJournal(kind: "zip" | "all" | "current") {
  const desktop = window.ipcRenderer;
  const date = journalStore.current?.date;
  const isPdf = kind !== "zip";
  const failure = isPdf ? "PDF export failed" : "Export failed";
  if (!desktop || (kind === "current" && !date)) {
    toast.error(failure);
    return;
  }

  try {
    const result = await journalStore.afterSaving(() => {
      if (kind === "zip") return desktop.exportEntries();
      if (kind === "current" && date) return desktop.printCurrentEntry(date);
      return desktop.printEntries();
    });
    if (!result) return;
    if (result.success) toast.success(isPdf ? "PDF saved successfully" : "Export successful");
    else if (result.error !== "cancelled") toast.error(failure, { description: result.error });
  } catch (error) {
    toast.error(failure, { description: error instanceof Error ? error.message : String(error) });
  }
}

const items: SideMenuItem[] = [
  {
    name: "Search",
    icon: Search,
    action: () => {
      searchStore.open();
    }
  },
  {
    name: "Export",
    icon: Download,
    action: () => exportJournal("zip")
  },
  {
    name: "Print All",
    icon: Printer,
    action: () => exportJournal("all")
  },
  {
    name: "Print Current",
    icon: FileText,
    action: () => exportJournal("current")
  },
  {
    name: "Settings",
    icon: Settings,
    action: () => {
      slidePanelStore.toggle();
    }
  }
];
</script>

<style scoped></style>
