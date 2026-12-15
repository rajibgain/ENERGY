export function validateVerificationReadings(beforeRaw, afterRaw) {
  const beforeVal = parseFloat(beforeRaw);
  const afterVal = parseFloat(afterRaw);

  if (!Number.isFinite(beforeVal) || !Number.isFinite(afterVal) || beforeVal < 0 || afterVal < 0 || beforeVal < afterVal) {
    return {
      ok: false,
      error: 'Enter non-negative readings where before reading >= after reading.',
      beforeVal: null,
      afterVal: null,
    };
  }

  return {
    ok: true,
    error: '',
    beforeVal,
    afterVal,
  };
}
