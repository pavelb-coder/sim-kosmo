<?php
/**
 * Проверка установочного ZIP так, как это делает сам Moodle
 * (tool_installaddon_installer): list_files() -> extract_versionphp_file()
 * -> detect_plugin_component_from_versionphp().
 *
 * Именно эти три шага дают в Moodle сообщение
 * «Не удается определить тип плагина. Пожалуйста, выберите тип плагина вручную.»
 *
 * Запуск: php moodle/tools/check-zip.php moodle/mod_cosmolab.zip
 */

$zipfilepath = $argv[1] ?? '';
if (!$zipfilepath || !is_readable($zipfilepath)) {
    fwrite(STDERR, "Нет файла: $zipfilepath\n");
    exit(2);
}

// --- аналог zip_packer::list_files() ---
$za = new ZipArchive();
if ($za->open($zipfilepath) !== true) {
    fwrite(STDERR, "Не удалось открыть архив\n");
    exit(2);
}
$files = [];
for ($i = 0; $i < $za->numFiles; $i++) {
    $name = $za->getNameIndex($i);
    $stat = $za->statIndex($i);
    $file = new stdClass();
    $file->pathname = $name;
    $file->size = $stat['size'];
    $file->is_directory = substr($name, -1) === '/';
    $files[] = $file;
}
$za->close();

printf("Записей в архиве: %d\n", count($files));

// --- extract_versionphp_file() ---
$rootdirname = null;
$found = null;
$reason = null;

foreach ($files as $file) {
    $pathnameitems = explode('/', $file->pathname);

    if (empty($pathnameitems)) {
        $reason = 'пустой pathname';
        break;
    }

    if ($rootdirname === null) {
        $rootdirname = $pathnameitems[0];
    }

    if ($rootdirname !== $pathnameitems[0]) {
        $reason = 'в архиве больше одного корневого каталога: ' . $file->pathname;
        break;
    }

    if (isset($pathnameitems[1]) && $pathnameitems[1] === 'version.php' && !$file->is_directory && $file->size > 0) {
        $found = $file->pathname;
    }
}

printf("Корневой каталог: %s\n", var_export($rootdirname, true));
printf("version.php: %s\n", var_export($found, true));

if ($reason !== null) {
    echo "ОШИБКА: $reason\n";
    exit(1);
}
if (!$found) {
    echo "ОШИБКА: version.php не найден на глубине 1\n";
    exit(1);
}

// --- detect_plugin_component_from_versionphp() ---
$za = new ZipArchive();
$za->open($zipfilepath);
$code = $za->getFromName($found);
$za->close();

$result = preg_match_all('#^\s*\$plugin->component\s*=\s*([\'"])(.+?_.+?)\1\s*;#m', $code, $matches);
printf("Совпадений в version.php: %d\n", $result);

if ($result === 1 && !empty($matches[2][0])) {
    echo "ОПРЕДЕЛЁННЫЙ КОМПОНЕНТ: " . $matches[2][0] . "\n";
    echo "ИТОГ: Moodle определит тип плагина автоматически.\n";
    exit(0);
}

echo "ИТОГ: Moodle НЕ сможет определить тип — будет сообщение typedetectionfailed.\n";
exit(1);
