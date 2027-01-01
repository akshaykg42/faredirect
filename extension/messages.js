// Text used by the comparison panel, itinerary rows, and booking banner.
(() => {
  const languages = ['en', 'es', 'fr', 'de', 'pt', 'hi'];
  const strings = {
    title: ['Airline only','Solo aerolíneas','Compagnies uniquement','Nur Fluggesellschaften','Só companhias aéreas','सिर्फ़ एयरलाइन'],
    fares: ['Airline fares','Tarifas de aerolíneas','Tarifs des compagnies','Flugpreise der Airlines','Tarifas das companhias','एयरलाइन के किराए'],
    intro: ['Compare fares sold directly by airlines, six flights at a time.',
      'Compara precios directos de las aerolíneas en grupos de seis vuelos.',
      'Comparez les tarifs des compagnies par groupes de six vols.',
      'Direktpreise der Airlines für je sechs Flüge vergleichen.',
      'Compare preços das companhias em grupos de seis voos.',
      'एक बार में छह फ़्लाइट के सीधे एयरलाइन से मिलने वाले किराए की तुलना करें।'],
    active: ['Lowest checked fare first','Primero la tarifa verificada más baja','Tarif vérifié le plus bas en premier',
      'Günstigster geprüfter Preis zuerst','Menor tarifa verificada primeiro','सबसे कम सत्यापित किराया पहले'],
    booking: ['See Booking options below','Consulta las opciones de reserva','Voir les options de réservation',
      'Buchungsoptionen ansehen','Consulte as opções de reserva','बुकिंग के विकल्प देखें'],
    book: ['Book with {0}','Reservar con {0}','Réserver avec {0}','Bei {0} buchen','Reserve com a {0}','{0} के साथ बुक करें'],
    quote: ['{0} with {1}','{0} con {1}','{0} avec {1}','{0} bei {1}','{0} com {1}','{1} से {0}'],
    manual: ['Check manually','Ver opciones','Vérifier le vol','Manuell prüfen','Ver opções','खुद जाँचें'],
    unverified: ['Price unverified','Precio sin verificar','Prix non vérifié','Preis ungeprüft','Preço não verificado','किराया सत्यापित नहीं है'],
    pending: ['Couldn’t check automatically. Open these flights to see booking options.',
      'Abre estos vuelos para comprobar las opciones de reserva.','Ouvrez ces vols pour vérifier les options de réservation.',
      'Diese Flüge öffnen, um die Buchungsoptionen zu prüfen.','Abra estes voos para conferir as opções de reserva.',
      'बुकिंग के विकल्प देखने के लिए ये फ़्लाइट खोलें।'],
    retry: ['Retry failed checks','Reintentar','Réessayer','Erneut prüfen','Tentar novamente','फिर जाँचें'],
    more: ['Check {0} more','Verificar {0} más','Vérifier {0} de plus','{0} weitere prüfen','Verificar mais {0}','{0} और जाँचें'],
    checking: ['Checking booking options…','Verificando opciones…','Vérification des tarifs…','Angebote werden geprüft…','Verificando opções…','किराए जाँचे जा रहे हैं…'],
    slow: ['Still waiting for prices. Turn off Airline only to see Google’s results.',
      'Aún esperamos los precios. Desactiva Solo aerolíneas para ver los resultados de Google.',
      'En attente des prix. Désactivez Compagnies uniquement pour voir les résultats de Google.',
      'Preise werden noch geladen. Deaktiviere „Nur Fluggesellschaften“ für die Google-Ergebnisse.',
      'Aguardando preços. Desative Só companhias aéreas para ver os resultados do Google.',
      'किराये लोड हो रहे हैं। Google के नतीजे देखने के लिए सिर्फ़ एयरलाइन बंद करें।'],
    reading: ['Reading one-way flights…','Buscando vuelos de ida…','Recherche des allers simples…','Hinflug wird gesucht…','Buscando voos de ida…','एकतरफ़ा फ़्लाइट खोज रहे हैं…'],
    count: ['{0} airline fares','{0} tarifas directas','{0} tarifs directs','{0} Direktpreise','{0} tarifas diretas','{0} सीधे किराए'],
    one: ['1 airline fare','1 tarifa directa','1 tarif direct','1 Direktpreis','1 tarifa direta','1 सीधा किराया'],
    progress: ['{0} of {1} checked','{0} de {1} verificados','{0} sur {1} vérifiés','{0} von {1} geprüft','{0} de {1} verificados','{1} में से {0} की जाँच हुई'],
    unavailable: ['{0} without airline offers','{0} sin tarifa directa','{0} sans tarif direct','{0} ohne Direktpreis','{0} sem tarifa direta','{0} का सीधा किराया नहीं मिला'],
    failed: ['{0} failed','{0} sin verificar','{0} échecs','{0} fehlgeschlagen','{0} falhas','{0} असफल'],
    none: ['No online airline fare identified in the loaded offers.','No se encontró ninguna tarifa directa.',
      'Aucun tarif direct trouvé.','Kein Direktpreis gefunden.','Nenhuma tarifa direta encontrada.','एयरलाइन का सीधा किराया नहीं मिला।'],
    unknown: ['No fares verified yet','Sin tarifas verificadas','Aucun tarif vérifié','Noch kein Preis bestätigt','Nenhuma tarifa verificada','अभी कोई किराया सत्यापित नहीं हुआ'],
    error: ['Couldn’t read these flights','No se pudieron leer los vuelos','Impossible de lire ces vols','Flüge konnten nicht geladen werden','Não foi possível ler os voos','फ़्लाइट की जानकारी नहीं मिली'],
    restore: ['Retry or switch off Airline only to see Google’s results.','Vuelve a intentarlo o desactiva el filtro.',
      'Réessayez ou désactivez le filtre.','Erneut versuchen oder Filter ausschalten.','Tente novamente ou desative o filtro.','फिर कोशिश करें या फ़िल्टर बंद करें।'],
    oneway: ['Choose a one-way trip to check airline prices.','Elige un viaje de solo ida.','Choisissez un aller simple.',
      'Bitte nur Hinflug auswählen.','Selecione uma viagem só de ida.','एकतरफ़ा यात्रा चुनें।'],
    change: ['change airports','cambio de aeropuerto','changement d’aéroport','Flughafenwechsel','troca de aeroporto','हवाई अड्डा बदलें'],
    nonstop: ['Nonstop','Directo','Sans escale','Nonstop','Sem escalas','नॉनस्टॉप'],
    stop: ['1 stop via {0}','1 escala en {0}','1 escale à {0}','1 Stopp in {0}','1 escala em {0}','{0} में 1 स्टॉप'],
    stops: ['{0} stops via {1}','{0} escalas en {1}','{0} escales à {1}','{0} Stopps über {1}','{0} escalas em {1}','{1} में {0} स्टॉप']
  };
  FareLocale.text = lang => {
    const index = Math.max(0, languages.indexOf(lang));
    return (key, ...values) => strings[key][index].replace(/\{(\d+)\}/g, (_, n) => values[n]);
  };
})();
