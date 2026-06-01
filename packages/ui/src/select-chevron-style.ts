import type { CSSProperties } from 'react'

const SELECT_CHEVRON_DATA_URL = `url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2210%22%20height%3D%2210%22%20viewBox%3D%220%200%2012%2012%22%3E%3Cpath%20fill%3D%22%23666%22%20d%3D%22M3%204.5L6%207.5L9%204.5%22%2F%3E%3C%2Fsvg%3E")`

export const selectChevronStyle: CSSProperties = {
  backgroundImage: SELECT_CHEVRON_DATA_URL,
  backgroundPosition: 'right 5px center',
  backgroundRepeat: 'no-repeat',
  backgroundSize: '10px 10px',
}
