const { Client, GatewayIntentBits, PermissionsBitField, ChannelType } = require('discord.js');

const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.GuildMembers,
    ]
});

const PREFIX = '!scrim';
let activeScrims = {};
let setupDone = {};

// Funksioni për t'i dhënë rol Scrims Team
async function giveTeamRole(member, teamRole) {
    if (teamRole && !member.roles.cache.has(teamRole.id)) {
        await member.roles.add(teamRole).catch(console.error);
    }
}

// Funksioni për heqjen e rolit Scrims Team nga të gjithë
async function removeTeamRole(guild, scrim) {
    const teamRole = guild.roles.cache.find(r => r.name === 'Scrims Team');
    if (teamRole) {
        for (const s of scrim.slots) {
            const m = await guild.members.fetch(s.user).catch(() => null);
            if (m) await m.roles.remove(teamRole).catch(console.error);
        }
    }
}

client.once('ready', () => {
    console.log('🤖 Scrims Bot u ndez!');
});

client.on('messageCreate', async (message) => {
    if (message.author.bot) return;
    const guildId = message.guild.id;

    // --- !setup ---
    if (message.content.toLowerCase() === '!setup') {
        if (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
            return message.reply('❌ Vetëm staf mund të bëjë setup!');
        }
        if (setupDone[guildId]) return message.reply('⚠️ Setup është bërë tashmë!');

        // Krijo rol Scrims Manager
        let managerRole = message.guild.roles.cache.find(r => r.name === 'Scrims Manager');
        if (!managerRole) {
            managerRole = await message.guild.roles.create({
                name: 'Scrims Manager',
                color: 'Blue',
                permissions: [
                    PermissionsBitField.Flags.ManageChannels,
                    PermissionsBitField.Flags.ManageRoles,
                ],
            });
        }

        // Krijo rol Scrims Team
        let teamRole = message.guild.roles.cache.find(r => r.name === 'Scrims Team');
        if (!teamRole) {
            teamRole = await message.guild.roles.create({
                name: 'Scrims Team',
                color: 'Green',
                permissions: [
                    PermissionsBitField.Flags.ViewChannel,
                ],
            });
        }

        setupDone[guildId] = true;
        return message.reply(`✅ Setup u krye! Rolat "Scrims Manager" dhe "Scrims Team" janë krijuar.`);
    }

    if (!setupDone[guildId]) return;
    if (!message.content.startsWith(PREFIX)) return;

    const args = message.content.slice(PREFIX.length).trim().split(/ +/);
    const command = args.shift().toLowerCase();
    const member = message.member;
    const hasManagerRole = member.roles.cache.some(r => r.name === 'Scrims Manager');
    const teamRole = message.guild.roles.cache.find(r => r.name === 'Scrims Team');

    if (!activeScrims[guildId]) activeScrims[guildId] = {};

    // --- !scrim create ---
    if (command === 'create') {
        if (!hasManagerRole) return message.reply('❌ Vetëm Scrims Manager mund të krijojë scrims!');
        const scrimName = args[0];
        const maxSlots = parseInt(args[1]) || 5;
        if (!scrimName) return message.reply('⚠️ Jepni një emër për scrim!');
        if (activeScrims[guildId][scrimName]) return message.reply('⚠️ Një scrim me këtë emër ekziston!');

        // Merr të gjitha kategoritë e server-it
        const categories = message.guild.channels.cache
            .filter(c => c.type === ChannelType.GuildCategory)
            .map(c => c.name);

        if (categories.length === 0) return message.reply('❌ Nuk ka kategori në server. Krijo të paktën një kategori.');

        // Shfaq listën e kategorive dhe pyet për emrin e kategorisë
        await message.reply(`📋 Zgjidhni një kategori nga lista duke shkruar emrin e saktë:\n${categories.join('\n')}`);

        const filter = m => m.author.id === message.author.id;
        const collected = await message.channel.awaitMessages({ filter, max: 1, time: 60000, errors: ['time'] }).catch(() => null);

        let category;
        if (collected && collected.first()) {
            const categoryName = collected.first().content;
            category = message.guild.channels.cache.find(c => c.type === ChannelType.GuildCategory && c.name.toLowerCase() === categoryName.toLowerCase());
        }

        if (!category) return message.reply('⚠️ Kategoria nuk u gjet, kanali do të krijohet në root.');

        // Krijo kanal scrim
        const scrimChannel = await message.guild.channels.create({
            name: `scrim-${scrimName}`,
            type: ChannelType.GuildText,
            parent: category?.id || null,
            permissionOverwrites: [
                {
                    id: message.guild.roles.everyone.id,
                    allow: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages],
                }
            ]
        });

        // Krijo kanal scrims-slots në të njëjtën kategori nëse nuk ekziston
        let slotsChannel = message.guild.channels.cache.find(c => c.name === 'scrims-slots' && c.type === ChannelType.GuildText);
        if (!slotsChannel) {
            slotsChannel = await message.guild.channels.create({
                name: 'scrims-slots',
                type: ChannelType.GuildText,
                parent: category?.id || null,
                permissionOverwrites: [
                    {
                        id: message.guild.roles.everyone.id,
                        deny: [PermissionsBitField.Flags.ViewChannel],
                    },
                    {
                        id: teamRole.id,
                        allow: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages],
                    },
                    {
                        id: member.guild.roles.cache.find(r => r.name === 'Scrims Manager')?.id,
                        allow: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.ManageChannels],
                    }
                ]
            });
        }

        activeScrims[guildId][scrimName] = {
            slots: [],
            maxSlots,
            channelId: scrimChannel.id
        };

        return message.reply(`✅ Scrim "${scrimName}" u krijua me max slots ${maxSlots} në kategori "${category?.name || 'root'}".`);
    }

    // --- !scrim join ---
    else if (command === 'join') {
        const scrimName = args[0];
        const teamName = args[1];
        if (!scrimName || !teamName) return message.reply('⚠️ Shembull: !scrim join SCRIMNAME TEAMNAME');

        const scrim = activeScrims[guildId][scrimName];
        if (!scrim) return message.reply('❌ Scrim i tillë nuk ekziston!');
        if (message.channel.id !== scrim.channelId) return message.reply(`⚠️ Komanda !scrim join duhet të përdoret në kanalin e scrimit ${scrimName}`);
        if (scrim.slots.some(s => s.user === member.id)) return message.reply('🎮 Ti je tashmë në scrim!');
        if (scrim.slots.length >= scrim.maxSlots) return message.reply('⚠️ Slots janë plot!');

        await giveTeamRole(member, teamRole);
        scrim.slots.push({ user: member.id, username: member.user.username, team: teamName });
        return message.channel.send(`✅ ${member.user.username} u bashkua me team "${teamName}"! Slots: ${scrim.slots.map(s => `${s.username}(${s.team})`).join(', ')}`);
    }

    // --- !scrim list ---
    else if (command === 'list') {
        const scrimName = args[0];
        if (!scrimName) return message.reply('⚠️ Shkruaj emrin e scrim për të parë slots!');
        const scrim = activeScrims[guildId][scrimName];
        if (!scrim) return message.reply('❌ Scrim i tillë nuk ekziston!');
        return message.reply(`📋 Slots për "${scrimName}": ${scrim.slots.map(s => `${s.username}(${s.team})`).join(', ') || 'Asnjë'}`);
    }

    // --- !scrim reset ---
    else if (command === 'reset') {
        if (!hasManagerRole) return message.reply('❌ Vetëm Scrims Manager mund ta bëjë këtë!');
        const scrimName = args[0];
        if (!scrimName) return message.reply('⚠️ Jepni emrin e scrim që do të resetoni!');
        const scrim = activeScrims[guildId][scrimName];
        if (!scrim) return message.reply('❌ Scrim i tillë nuk ekziston!');

        await removeTeamRole(message.guild, scrim);
        scrim.slots = [];
        const channel = message.guild.channels.cache.get(scrim.channelId);
        channel?.send('🔄 Slots u resetuan dhe roli Scrims Team u hoq nga të gjithë!');
        return message.reply(`✅ Scrim "${scrimName}" u resetua`);
    }

    // --- !scrim help ---
    else if (command === 'help') {
        return message.reply(`
📌 **Komandat e Scrims Bot**
\`!setup\` - Krijo rol Scrims Manager dhe Scrims Team
\`!scrim create NAME MAXSLOTS\` - Krijo scrim të ri dhe kanalin scrims-slots (zgjedh kategori)
\`!scrim join NAME TEAMNAME\` - Bashkohu në scrim (Vetëm në kanalin e scrimit)
\`!scrim list NAME\` - Shiko slots aktuale
\`!scrim reset NAME\` - Reset slots dhe hiq rolin Scrims Team
\`!scrim help\` - Shfaq këtë mesazh
        `);
    }

    else {
        return message.reply('⚠️ Komandë e panjohur! Shkruaj `!scrim help` për të parë të gjitha komandat.');
    }
});

// Vendos tokenin tënd si string
client.login(process.env.TOKEN);
