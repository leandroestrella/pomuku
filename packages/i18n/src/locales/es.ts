import type { SharedStrings } from './en.js'

export const es: SharedStrings = {
  common: {
    loading: 'un momento',
    empty: 'aquí todavía no hay nada',
    cancel: 'cancelar',
    save: 'guardar',
    close: 'cerrar',
    search: 'buscar',
    all: 'todo',
    back: 'atrás',
    of: 'de',
    loadFailed: 'no pude llegar a los datos de la app. quizás es solo la conexión.',
    retry: 'reintentar',
  },
  auth: {
    demo: 'datos de ejemplo',
    notConfigured: 'inicio de sesión aún no configurado',
    signIn: 'iniciar sesión',
    signOut: 'cerrar sesión',
    signingIn: 'cargando google…',
    notAuthorized: 'no estás en la lista',
    wallTitle: 'esta parte es privada',
    wallBody: 'inicia sesión arriba a la derecha para verla.',
    wallNotAllowed:
      'iniciaste sesión, pero esta cuenta de google no está en la lista. pídele a quien lleva esta app que te agregue, o cierra sesión y prueba con otra cuenta.',
    signInFailed: 'no se pudo iniciar sesión, inténtalo de nuevo',
  },
  data: {
    offline: 'estás sin conexión',
    pending_one: '{{count}} cambio aún sin enviar',
    pending_other: '{{count}} cambios aún sin enviar',
    outdated: 'esto cambió desde que lo abriste. ahora ves lo más reciente: revisa e inténtalo de nuevo.',
    notSent: 'un cambio hecho sin conexión no se pudo guardar',
  },
  nav: {
    language: 'cambiar idioma',
    about: 'acerca de',
    repo: 'código fuente',
    privacy: 'privacidad',
  },
}
