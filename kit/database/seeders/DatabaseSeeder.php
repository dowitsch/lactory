<?php

namespace Database\Seeders;

use App\Models\User;
use Illuminate\Database\Console\Seeds\WithoutModelEvents;
use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\Hash;

class DatabaseSeeder extends Seeder
{
    use WithoutModelEvents;

    /**
     * Seed the application's database.
     *
     * No factories or fake() here: previews run the production image, which has no dev dependencies (no Faker).
     * Login on every preview: test@example.com / password.
     */
    public function run(): void
    {
        $user = User::query()->firstOrNew(['email' => 'test@example.com']);
        $user->forceFill([
            'name' => 'Test User',
            'password' => Hash::make('password'),
            'email_verified_at' => now(),
        ])->save();
    }
}
