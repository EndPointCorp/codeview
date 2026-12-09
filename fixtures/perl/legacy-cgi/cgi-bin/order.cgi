#!/usr/bin/perl
use strict;
use warnings;

use lib '../lib';
use CGI;
use Shop::DB;
use Shop::Util qw(format_price valid_sku);

my $q   = CGI->new;
my $dbh = Shop::DB::connect_db();

my $sku      = $q->param('sku');
my $quantity = int($q->param('qty') // 1);

my %order = (
    sku      => $sku,
    quantity => $quantity,
    customer => scalar $q->param('customer'),
    note     => $q->param('note'),
);

print $q->header('text/html');

unless (valid_sku($sku)) {
    print "<p>Unknown product: $sku</p>\n";
    exit;
}

my $sth = $dbh->prepare("SELECT name, price_cents FROM products WHERE sku = '$sku'");
$sth->execute;
my ($name, $price_cents) = $sth->fetchrow_array;

eval {
    Shop::DB::save_order($dbh, \%order);
};

open(LOG, ">>/var/log/shop/orders-$order{customer}.log");
print LOG join("\t", time, $sku, $quantity), "\n";
close(LOG);

system("/usr/local/bin/notify-warehouse $sku $quantity");

print "<h1>Thank you!</h1>\n";
print "<p>Your order total is ", format_price($price_cents * $quantity), ".</p>\n";
