<?php

use App\Models\User;
use Illuminate\Contracts\Http\Kernel;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Vite;

// 🔥 Smoke test run INSIDE an app container: `docker exec -i <container> php < scripts/prod-smoke.php`.
// Read-only: GETs every parameterless page route in-process as the first user (+ guest), reports 5xx, oversized
// response headers (nginx fastcgi buffer is 8k → 502, T-131) and pending migrations (T-133). Exit 1 on any finding.
chdir('/var/www/html');
require 'vendor/autoload.php';
$app = require 'bootstrap/app.php';
$kernel = $app->make(Kernel::class);
$app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();
if (getenv('SMOKE_NO_HOT')) {
    Vite::useHotFile('/nonexistent-hot');
}
$bad = [];
// 1) pending migrations
Artisan::call('migrate:status', ['--pending' => true]);
$pending = array_values(array_filter(explode("\n", Artisan::output()), fn ($l) => str_contains($l, 'Pending')));
if ($pending) {
    $bad[] = count($pending).' pending migration(s): '.trim(preg_replace('/\s+/', ' ', $pending[0]));
}
// 2) every parameterless GET page route
$skip = '#^(api/|_|\.well-known|telescope|horizon|sanctum|storage|up$|logout|tv(/|$)|media/player|media/state|passkeys|user/|pair$|register|email/|two-factor|settings/tv/pairing|homelab/indexers/catalog|settings/departures/search|.*\.(xml|txt|json|webmanifest|ics)$|.*(stream|download|export|callback|redirect|oauth|webhook|events|sse|poll|audio|image|photo|thumb|qr|calendar\.ics))#';
$uris = [];
foreach (app('router')->getRoutes() as $r) {
    if (! in_array('GET', $r->methods()) || str_contains($r->uri(), '{') || preg_match($skip, $r->uri())) {
        continue;
    }
    $uris[] = '/'.ltrim($r->uri(), '/');
}
$uris = array_values(array_unique($uris));
$user = User::query()->orderBy('id')->first();
$host = parse_url(config('app.url'), PHP_URL_HOST);
$checked = 0;
foreach ([null, $user] as $who) {
    foreach ($uris as $u) {
        auth()->forgetGuards();
        if ($who) {
            auth()->login($who);
        }
        $req = Request::create($u, 'GET', [], [], [], ['HTTPS' => 'on', 'HTTP_HOST' => $host, 'HTTP_ACCEPT' => 'text/html']);
        try {
            $res = $kernel->handle($req);
        } catch (Throwable $e) {
            $bad[] = "$u → exception ".get_class($e);

            continue;
        }
        $checked++;
        $hdr = 0;
        foreach ($res->headers->allPreserveCaseWithoutCookies() as $k => $v) {
            foreach ($v as $x) {
                $hdr += strlen($k) + strlen((string) $x) + 4;
            }
        }
        foreach ($res->headers->getCookies() as $c) {
            $hdr += strlen((string) $c) + 14;
        }
        $as = $who ? 'user' : 'guest';
        if ($res->getStatusCode() >= 500 && $res->getStatusCode() !== 503) {
            $bad[] = "$u ($as) → {$res->getStatusCode()}";
        }
        if ($hdr > 7000) {
            $bad[] = "$u ($as) → response headers {$hdr} B (nginx limit 8k → 502)";
        }
        $kernel->terminate($req, $res);
        app('auth')->forgetGuards();
    }
}
echo $bad ? '✖ smoke: '.count($bad)." problem(s) on $checked requests\n - ".implode("\n - ", array_slice(array_unique($bad), 0, 15))."\n" : "✅ smoke: $checked requests, 0 × 5xx, headers < 7 KB, no pending migrations\n";
exit($bad ? 1 : 0);
