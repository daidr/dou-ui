<script setup lang="ts">
import { ref } from 'vue'
import { DouDatePicker, DouInputDate, DouPagination, type DateRange } from 'dou-ui'

const dates = ref<DateRange | null>(['2026-12-01', '2026-12-26'])
const minutes = ref<DateRange | null>(['2026-12-01 09:01', '2026-12-26 18:59'])
const seconds = ref<DateRange | null>(['2026-12-01 09:01:23', '2026-12-26 18:59:56'])
const page = ref(54132)
const extras = new URLSearchParams(location.search).has('extras')
</script>

<template>
  <strong>日期范围</strong>
  <DouInputDate v-model="dates" range picker clearable />
  <DouDatePicker v-model="dates" range clearable />
  <strong>日期时间范围 · 分钟</strong>
  <DouInputDate v-model="minutes" range type="datetime" />
  <DouDatePicker v-model="minutes" range type="datetime" />
  <strong>日期时间范围 · 秒</strong>
  <DouInputDate v-model="seconds" range type="datetime" time-format="HH:mm:ss" picker clearable />
  <DouDatePicker v-model="seconds" range type="datetime" time-format="HH:mm:ss" clearable />
  <strong>分页 · 共 1,000,000 页</strong>
  <div style="display: flex">
    <DouPagination v-model:page="page" :total="9999999" />
  </div>
  <template v-if="extras">
    <DouInputDate
      v-model="seconds"
      type="datetime"
      range
      time-format="HH:mm:ss"
      display-format="DD/MM/YYYY hh:mm:ss A"
    />
    <DouDatePicker
      v-model="seconds"
      type="datetime"
      range
      time-format="HH:mm:ss"
      display-format="YYYY[年]MM[月]DD[日]"
    />
    <DouPagination
      v-model:page="page"
      :total="9999999"
      :siblings="2"
      :boundaries="2"
      show-total
      show-jumper
      :page-sizes="[10, 20]"
    />
  </template>
</template>
