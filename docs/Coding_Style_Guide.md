# Style Guide

## General Principles
  - KISS & DRY: Prioritize simplicity; eliminate redundancy
  - Don't refactor code you don't understand
  - Don't remove comments unless told to do so
  - Ask questions before making architectural decisions
  - Don't make assumptions about code you cannot see
  - Brief, high-signal comments only
  - Don't leave important logic uncommented
  - Explain intent, not syntax
  - Don't drown out the code with text. Keep it balanced
  - No filler words
  - Don't change variable names without good reason
  - Don't rewrite code without good reason
  - Don't reformat code without good reason

## JavaScript
  - No ending `;`
  - Space after keywords; no space after function names
  - Concise, clear `camelCase` variables
  - 80-col limit, do not wrap early unless required
  - No internal padding
  - Vertically align `=` in blocks
  - 2 blank lines between multiline functions
  - Use truthy/falsy (no `== 0`)
  - Flip `>` and `>=` to `<` and `<=`
  - No `{}` for 1-line `if`, `else`, `while`
  - Single statement `if`, `else`, `while` and functions stay on one line unless child is `if`, `else`, `while`
  - Do not put multiple statements on a single line
  - Don't pad inside `()` or `{}`
  - Always leave space around binary operators
  - No space between unary operators and their operand

## Vue.js
  - Use options API
  - Use `.vue` extension
  - Order: `<script>`, then `<template>`, then `<style>`
  - Use Pug with commas between attributes
  - Keep Pug attributes on one line up to the 80-col limit
  - Use Stylus
