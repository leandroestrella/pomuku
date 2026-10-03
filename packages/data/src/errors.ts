/** The backend's own refusal, with the http status it came with. */
export class ApiError extends Error {
  status: number
  details?: unknown
  constructor(status: number, message: string, details?: unknown) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.details = details
  }
}

/**
 * The request never got an answer from the backend: no network, a timeout, or
 * a server error. As opposed to a refusal, which is the backend's real answer
 * and is never tried again.
 */
export class TransientApiError extends ApiError {
  constructor(message: string, status = 0) {
    super(status, message)
    this.name = 'TransientApiError'
  }
}

/**
 * A save was refused because the row has been saved since the copy it was
 * made from. The copies on this device now hold the latest row (`row`), so the
 * page shows it and the person can look again and repeat the change.
 */
export class OutdatedDataError extends ApiError {
  row: unknown
  constructor(message: string, row: unknown) {
    super(409, message, { row })
    this.name = 'OutdatedDataError'
    this.row = row
  }
}
