/** An error whose message is a translation key, safe to show to the user. */
export class AppError extends Error {
  constructor(
    public readonly key: string,
    public readonly status: number = 400,
    public readonly vars: Record<string, string | number> = {},
  ) {
    super(key);
  }
}

export class PermissionError extends AppError {
  constructor(public readonly permission: string) {
    super('error.forbidden', 403);
  }
}

export class NotFoundError extends AppError {
  constructor() {
    super('error.notFound', 404);
  }
}

export class ValidationError extends AppError {
  constructor(key: string, vars: Record<string, string | number> = {}) {
    super(key, 422, vars);
  }
}
