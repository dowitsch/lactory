<?php

namespace Tests;

use Illuminate\Foundation\Testing\TestCase as BaseTestCase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;
use Laravel\Fortify\Features;

abstract class TestCase extends BaseTestCase
{
    /**
     * Factory guard rails for every test:
     * - No test renders through Inertia SSR: ship runs copy public/hot, and the SSR call to the Vite dev server would
     *   otherwise land in Http::fake() and break Http::assertNothingSent() after a page GET.
     * - No test reaches the real internet: unfaked or unmatched Http requests throw StrayRequestException.
     * - `make test-timeshift` sets TEST_CLOCK_SHIFT (e.g. "+3 days"): every test starts on a shifted, frozen clock, so a
     *   test that creates data at now() and only then travels to a fixed date fails today, not on that date.
     * - `make test-redis` runs the 'redis' group on a throwaway real Redis: start every test on an empty store.
     */
    protected function setUp(): void
    {
        parent::setUp();

        config(['inertia.ssr.enabled' => false]);
        Http::preventStrayRequests();

        $clockShift = getenv('TEST_CLOCK_SHIFT');
        if (is_string($clockShift) && $clockShift !== '') {
            Carbon::setTestNow(Carbon::now()->modify($clockShift));
        }

        if (config('cache.default') === 'redis') {
            Cache::store('redis')->flush();
        }
    }

    protected function skipUnlessFortifyHas(string $feature, ?string $message = null): void
    {
        if (! Features::enabled($feature)) {
            $this->markTestSkipped($message ?? "Fortify feature [{$feature}] is not enabled.");
        }
    }
}
