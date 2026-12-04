<template>
  <main
    ref="scrollContainer"
    class="scroll-container w-full tracking-widest">
    <EditorContent :editor="editor" />
  </main>

  <CustomScrollbar :scroll-container="scrollContainer" />
</template>

<script setup lang="ts">
import CustomScrollbar from "@/components/shared/scrollbar/CustomScrollbar.vue";
import { FocusParagraph } from "@/lib/editor/focus-paragraph.js";
import { mapJournalOffset, serializeJournal } from "@/lib/editor/journal-content";
import { createSpellcheck, spellcheckKey } from "@/lib/editor/spellcheck";
import { recheckMatch } from "@/lib/search/search-entries";
import { useEditorStore } from "@/store/editor-store";
import { useJournalStore } from "@/store/journal-store";
import { useSearchStore } from "@/store/search-store";
import { useSettingsStore } from "@/store/settings-store";
import { convertDateToFile } from "@shared/utils/date-utils";
import { Extension } from "@tiptap/core";
import { BackgroundColor, TextStyle } from "@tiptap/extension-text-style";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import StarterKit from "@tiptap/starter-kit";
import { Editor, EditorContent } from "@tiptap/vue-3";
import { storeToRefs } from "pinia";
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import { toast } from "vue-sonner";

interface EditorWithFocusMode extends Editor {
  commands: Editor["commands"] & {
    setFocusMode: (enabled: boolean) => boolean;
  };
}

// ------------------------ Props

const props = defineProps({
  modelValue: {
    type: String,
    default: ""
  }
});

// ------------------------ Emits

const emit = defineEmits(["update:modelValue"]);

// ------------------------ Variables

const editor = ref<Editor>();
const scrollContainer = ref<HTMLElement | null>(null);
const isSettingContent = ref(false);

const { setIsTyping } = useEditorStore();
const { focusMode } = storeToRefs(useEditorStore());
const journalStore = useJournalStore();
const searchStore = useSearchStore();

const settingsStore = useSettingsStore();
const { fontSize, textWidth, paragraphSpacing, spellcheck, spellcheckWords } =
  storeToRefs(settingsStore);

const searchHighlight = new PluginKey<DecorationSet>("search-highlight");
const SearchHighlight = Extension.create({
  name: "searchHighlight",
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: searchHighlight,
        state: {
          init: () => DecorationSet.empty,
          apply: (transaction, previous) => {
            const range: { from: number; to: number } | null | undefined =
              transaction.getMeta(searchHighlight);
            if (range) {
              return DecorationSet.create(transaction.doc, [
                Decoration.inline(range.from, range.to, {
                  class: "search-highlight",
                  style: "background-color: rgb(var(--accent-300) / 0.55)"
                })
              ]);
            }
            return range === null || transaction.docChanged ? DecorationSet.empty : previous;
          }
        },
        props: { decorations: (state) => searchHighlight.getState(state) }
      })
    ];
  }
});

let highlightClearTimer: ReturnType<typeof setTimeout> | null = null;

// ------------------------ Helpers

const revealPlainTextRange = (startOffset: number, endOffset: number): boolean => {
  const entry = journalStore.current;
  if (!editor.value || !entry || endOffset <= startOffset) return false;

  const { doc } = editor.value.state;
  const from = mapJournalOffset(doc, entry.content, startOffset);
  const to = mapJournalOffset(doc, entry.content, endOffset);

  if (from === null || to === null || to <= from) return false;

  if (highlightClearTimer) {
    clearTimeout(highlightClearTimer);
    highlightClearTimer = null;
  }

  const instance = editor.value;
  instance.view.dispatch(instance.state.tr.setMeta(searchHighlight, { from, to }));
  instance.commands.focus(to, { scrollIntoView: false });
  scrollToCursor(true);

  highlightClearTimer = setTimeout(() => {
    if (editor.value === instance) {
      instance.view.dispatch(instance.state.tr.setMeta(searchHighlight, null));
    }
    highlightClearTimer = null;
  }, 1500);

  return true;
};

const tryApplyPendingReveal = () => {
  const reveal = searchStore.pendingReveal;

  if (!reveal || !editor.value) return;

  searchStore.clearPendingReveal();
  const entry = journalStore.current;
  if (
    !entry ||
    settingsStore.libraryLocation !== reveal.library ||
    convertDateToFile(entry.date) !== convertDateToFile(reveal.match.date)
  )
    return;
  const match = recheckMatch(entry, reveal.query, reveal.match);
  if (!match || !revealPlainTextRange(match.startOffset, match.endOffset)) {
    toast.info("That search match is no longer available.");
  }
};

const scrollToCursor = (smooth = true) => {
  if (!editor.value || !scrollContainer.value) return;

  const editorInstance = editor.value;
  const container = scrollContainer.value;

  requestAnimationFrame(() => {
    const { view } = editorInstance;

    const { state } = view;

    const { from } = state.selection;

    const coords = view.coordsAtPos(from);

    const containerRect = container.getBoundingClientRect();

    // Use the visible height of the container (what's actually visible in viewport)
    // The container might extend beyond the viewport, so use the actual visible portion
    const viewportHeight = window.innerHeight;
    const visibleTop = Math.max(0, containerRect.top);
    const visibleBottom = Math.min(viewportHeight, containerRect.bottom);
    const visibleHeight = visibleBottom - visibleTop;

    // The center of the visible area, adjusted for titlebar area
    // Users perceive center as center of content area, not including titlebar
    const titlebarOffset = 60;
    const visibleCenterY = visibleTop + visibleHeight / 2 - titlebarOffset / 2;

    // Use the vertical center of the cursor line
    const cursorVerticalCenter = (coords.top + coords.bottom) / 2;

    // How far the cursor center is from the visible center
    const offsetFromCenter = cursorVerticalCenter - visibleCenterY;

    // Adjust scroll to bring cursor to visible center
    const newScrollTop = container.scrollTop + offsetFromCenter;

    container.scrollTo({
      top: newScrollTop,
      behavior: smooth ? "smooth" : "auto"
    });
  });
};

// ------------------------ Lifecycle

onMounted(() => {
  editor.value = new Editor({
    extensions: [
      StarterKit,
      TextStyle,
      BackgroundColor,
      SearchHighlight,
      createSpellcheck({
        isEnabled: () => spellcheck.value,
        customWords: () => spellcheckWords.value,
        addWord: settingsStore.addSpellingWord
      }),
      FocusParagraph.configure({
        enabled: focusMode.value
      })
    ],
    content: props.modelValue,
    autofocus: "end",
    editorProps: {
      attributes: {
        spellcheck: "false",
        class: "text-lg p-4 mb-12"
      }
    },

    onCreate: () => {
      // Scroll to center the cursor after editor is created and content is rendered
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          scrollToCursor(false);
        });
      });
    },

    onUpdate: () => {
      if (highlightClearTimer) {
        clearTimeout(highlightClearTimer);
        highlightClearTimer = null;
      }

      emit("update:modelValue", editor.value?.getHTML());

      setIsTyping(true);
      scrollToCursor(!isSettingContent.value);

      if (editor.value) {
        journalStore.updateContent(serializeJournal(editor.value.state.doc));
      }
    }
  });

  editor.value?.view.dom.style.setProperty("--paragraph-spacing", `${paragraphSpacing.value}px`);
  editor.value?.view.dom.style.setProperty("--font-size", `${fontSize.value}px`);
  scrollContainer.value?.style.setProperty("--text-width", `${textWidth.value}px`);
});

onBeforeUnmount(() => {
  if (highlightClearTimer) {
    clearTimeout(highlightClearTimer);
    highlightClearTimer = null;
  }
  editor.value?.destroy();
});

// ------------------------ Watch

watch(
  () => props.modelValue,

  (value) => {
    if (!editor.value) return;

    const isSame = editor.value.getHTML() === value;

    if (isSame) {
      return;
    }

    isSettingContent.value = true;
    editor.value.commands.setContent(value, { emitUpdate: false });

    // Scroll to top after content is set (when switching entries)
    requestAnimationFrame(() => {
      const highlight = editor.value && searchHighlight.getState(editor.value.state);
      if (scrollContainer.value && !highlight?.find().length) {
        scrollContainer.value.scrollTo({ top: 0, behavior: "auto" });
      }
      isSettingContent.value = false;
    });
  }
);

watch(
  () => searchStore.pendingReveal,
  (reveal) => {
    if (reveal) tryApplyPendingReveal();
  },
  { flush: "post" }
);

watch(
  () => journalStore.editingPaused,
  (paused) => editor.value?.setEditable(!paused, false),
  { flush: "sync" }
);

watch([spellcheck, spellcheckWords], () => {
  const view = editor.value?.view;
  if (view) view.dispatch(view.state.tr.setMeta(spellcheckKey, true));
});

watch(paragraphSpacing, (value) => {
  if (editor.value) {
    editor.value.view.dom.style.setProperty("--paragraph-spacing", `${value}px`);
  }
});

watch(fontSize, (value) => {
  if (editor.value) {
    editor.value.view.dom.style.setProperty("--font-size", `${value}px`);
  }
});

watch(textWidth, (value) => {
  if (scrollContainer.value) {
    scrollContainer.value.style.setProperty("--text-width", `${value}px`);
  }
});

watch(focusMode, (value) => {
  if (editor.value) {
    (editor.value as EditorWithFocusMode).commands.setFocusMode(value);
  }
});

// ------------------------ Methods

const focusEnd = () => {
  if (!editor.value) return;

  const { doc } = editor.value.state;
  const endPos = doc.content.size;

  editor.value.chain().focus().setTextSelection(endPos).run();
};

// ------------------------ Expose

defineExpose({
  paragraphSpacing,
  focusEnd,
  revealPlainTextRange
});
</script>

<style scoped></style>
