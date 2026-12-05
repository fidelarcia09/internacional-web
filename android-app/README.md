# Gamers Gold Top-Up — Android (Flutter)

Este directorio está reservado para la aplicación Android nativa desarrollada con Flutter.

## Objetivo

Adaptar la experiencia de Gamers Gold Top-Up a una aplicación Android fluida, manteniendo la web existente sin cambios.

## Integración

- Conectar con el mismo proyecto Supabase que utiliza la web.
- Reutilizar autenticación, datos, pedidos, saldo GGT, puntos GGP, misiones, referidos y soporte.
- No crear una segunda base de datos ni duplicar reglas de negocio.
- Usar únicamente la clave pública de cliente de Supabase; nunca incluir claves secretas o service_role en la app.

## Identidad visual

- Fondo principal: `#050B18`
- Fondo secundario: `#081A35`
- Cian de inicio: `#24EFFF`
- Cian de páginas de juegos: `#00C6FF`
- Azul complementario: `#007BFF`
- Texto principal: `#F5F4F1`
- Texto secundario: `#92949C`
- Dorado: `#FFD000`, solo en los acentos donde ya se utiliza en la web.

## Rendimiento y seguridad

- Priorizar renderizados eficientes, listas paginadas y carga diferida de imágenes.
- Evitar trabajo pesado en el hilo principal y animaciones costosas.
- Respetar las políticas RLS existentes de Supabase.
- No modificar tablas, RPC, políticas ni funciones del backend como parte del scaffold de Flutter.

> La carpeta se crea como espacio de trabajo inicial. La aplicación Flutter y sus dependencias se incorporarán después de inspeccionar la configuración real de autenticación y los recursos reutilizables de la web.
