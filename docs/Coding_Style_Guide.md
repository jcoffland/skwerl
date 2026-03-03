# Style Guide

## General Principles
  - **KISS & DRY:** Prioritize simplicity; eliminate redundancy.
  - **Refactoring:** Don't refactor code you don't understand.
  - **Question:** Ask questions before making architectural decisions.  Don't make assumptions about code you cannot see.
  - **Comments:** Brief, high-signal notes only. Explain intent, not syntax.  Don't drown out the code with text. Keep it balanced.
  - **Readability:** No filler words. Balance terse code with descriptive naming to ensure logic isn't "disguised."

## JavaScript
  - **Syntax:** No ending `;`. Space after keywords; no space after function names.
  - **Naming:** Concise, clear `camelCase` variables.
  - **Formatting:** 80-col limit. No internal padding. Vertically align `=` in blocks.
  - **Structure:** 2 blank lines between multiline functions.
  - **Logic:** Use truthy/falsy (no `== 0`). Flip `>`/`>=` to `<`/`<=`.
  - **Control Flow:** No `{}` for 1-line `if/else/while`.
  - **One-liners:** 1-line `if/else/while` and 1-stmt functions stay on one line unless the child statement is also `if/else/while`.
  - **No-Padding:** Don't pad inside `()` or `{}`.
  - **Operator:** Always leave space around binary operators and no space between unary operators and their operand.

## Vue.js
  - **Files:** Use `.vue` extension.
  - **Order:** `<script>`, then `<template>`, then `<style>`.
  - **Template:** Use **Pug** with commas between attributes. Keep attributes on one line up to the 80-col limit.
  - **Style:** Use **Stylus**.
