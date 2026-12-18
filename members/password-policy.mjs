export const minPasswordLength = 6
export const maxNewPasswordLength = 15

// Count Unicode code points in both the API and the browser's pattern check.
// HTML minlength alone counts a supplementary character twice.
export const newPasswordPattern = new RegExp(`^.{${minPasswordLength},${maxNewPasswordLength}}$`, 'u')
