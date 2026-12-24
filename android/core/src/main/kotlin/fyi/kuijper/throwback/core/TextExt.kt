package fyi.kuijper.throwback.core

/** Trimmed string, or null when it is null/blank. */
fun String?.trimToNull(): String? = this?.trim()?.ifBlank { null }
