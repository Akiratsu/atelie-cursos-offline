let currentCsrf = '';

export function setCsrfToken(token: string) {
  currentCsrf = token;
}

export function getCsrfToken() {
  return currentCsrf;
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function apiFetch<T>(url: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  const method = (options.method || 'GET').toUpperCase();

  if (method !== 'GET' && method !== 'HEAD') {
    if (currentCsrf) {
      headers.set('X-CSRF-Token', currentCsrf);
    }
    if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
  }

  const response = await fetch(url, {
    ...options,
    headers,
    credentials: 'same-origin',
  });

  const contentType = response.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await response.json() : null;

  if (!response.ok) {
    throw new ApiError(data?.error || `Erro HTTP ${response.status}`, response.status);
  }
  return data as T;
}

export function uploadWithProgress<T>(
  url: string,
  method: 'POST' | 'PATCH',
  formData: FormData,
  onProgress?: (percent: number) => void,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(method, url);
    xhr.withCredentials = true;
    if (currentCsrf) {
      xhr.setRequestHeader('X-CSRF-Token', currentCsrf);
    }
    xhr.responseType = 'json';

    xhr.upload.addEventListener('progress', (event) => {
      if (event.lengthComputable && onProgress) {
        onProgress(Math.round((event.loaded * 100) / event.total));
      }
    });

    xhr.addEventListener('load', () => {
      const payload = xhr.response;
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(payload as T);
      } else {
        reject(new ApiError(payload?.error || `Falha no envio (HTTP ${xhr.status})`, xhr.status));
      }
    });

    xhr.addEventListener('error', () => {
      reject(new ApiError('Conexão interrompida durante o envio.', 0));
    });

    xhr.addEventListener('abort', () => {
      reject(new ApiError('Envio cancelado.', 0));
    });

    xhr.send(formData);
  });
}
